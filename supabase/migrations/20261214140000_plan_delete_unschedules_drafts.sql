-- Fixes from the post-release audit (14 Dec 2026).
--
-- 1. A deleted next-month plan is unscheduled. Before, a deleted plan kept
--    revisionScheduleStatus 'scheduled', so the month job (and the deferred
--    scheduled-plan trigger, fired by the delete itself) could still start it
--    and open months from a deleted plan. The app now offers deleting next
--    month's plan on its own. Redefines aitask_delete_client_plan
--    (20261214130000) with that change.
-- 2. Index the tutorial feedback member key (database adviser).

-- 1.
create or replace function public.aitask_delete_client_plan(p_workspace_id text, p_plan_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.aitask_entities%rowtype;
  v_member_id text;
  v_lineage text[];
  v_cycles text[];
  v_mark jsonb;
  v_command text := current_setting('aitask.command_type', true);
begin
  select * into v_plan from public.aitask_entities
  where workspace_id = p_workspace_id and entity_type = 'client_plan' and entity_id = p_plan_id
  for update;
  if v_plan.entity_id is null or v_plan.data ? 'planDeletedAt' then
    raise check_violation using message = 'Plan not found.';
  end if;
  v_member_id := private.aitask_require_plan_editor(p_workspace_id, v_plan.client_id);
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':service-client:' || v_plan.client_id, 0));

  -- Only this plan, and any next-month plan copied from it that has not
  -- started (a draft). Earlier versions keep their months.
  with recursive scope(plan_id) as (
    select p_plan_id
    union
    select plan.entity_id
    from public.aitask_entities plan
    join scope on plan.data ->> 'supersedesPlanId' = scope.plan_id
    where plan.workspace_id = p_workspace_id
      and plan.entity_type = 'client_plan'
      and plan.client_id = v_plan.client_id
      and plan.data ->> 'status' = 'Draft'
      and not (plan.data ? 'planDeletedAt')
  )
  select coalesce(array_agg(plan_id), array[]::text[]) into v_lineage from scope;
  select coalesce(array_agg(cycle.entity_id), array[]::text[]) into v_cycles
  from public.aitask_entities cycle
  where cycle.workspace_id = p_workspace_id and cycle.entity_type = 'service_cycle'
    and cycle.data ->> 'planId' = any(v_lineage);

  if exists (
    select 1 from public.aitask_entities payment
    where payment.workspace_id = p_workspace_id
      and payment.entity_type = 'service_cycle_payment'
      and payment.data ->> 'cycleId' = any(v_cycles)
      and coalesce(payment.data ->> 'voidedAt', '') = ''
  ) then
    raise check_violation using message = 'This plan has a payment recorded. Void its payments before deleting the plan.';
  end if;

  v_mark := jsonb_build_object('planDeletedAt',
    to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'planDeletedBy', v_member_id);
  perform set_config('aitask.command_type', 'client_plan.delete', true);
  perform set_config('aitask.month_edit', 'allowed', true);
  perform set_config('aitask.delete_plan', 'allowed', true);

  -- Months stop (Cancelled) and are hidden with their deliveries and comments.
  update public.aitask_entities
  set data = data || v_mark || case when coalesce(data ->> 'status', 'Draft') <> 'Cancelled'
    then jsonb_build_object('status', 'Cancelled') else '{}'::jsonb end
  where workspace_id = p_workspace_id and entity_type = 'service_cycle' and entity_id = any(v_cycles);
  update public.aitask_entities
  set data = data || v_mark
  where workspace_id = p_workspace_id and entity_type in ('deliverable', 'cycle_comment') and cycle_id = any(v_cycles);
  update public.aitask_entities
  set data = data || v_mark
  where workspace_id = p_workspace_id and entity_type = 'service_pricing_snapshot'
    and (data ->> 'parentId' = any(v_cycles) or data ->> 'parentId' = any(v_lineage));
  -- Plans end, so no further month starts from them.
  update public.aitask_entities
  -- A deleted next-month plan is unscheduled, so neither the month job nor
  -- the scheduled-plan trigger starts it.
  set data = data || v_mark || case
    when data ->> 'status' in ('Active', 'Paused') then jsonb_build_object('status', 'Ended')
    when data ->> 'status' = 'Draft' and data ->> 'revisionScheduleStatus' = 'scheduled' then jsonb_build_object('revisionScheduleStatus', 'draft')
    else '{}'::jsonb end
  where workspace_id = p_workspace_id and entity_type = 'client_plan' and entity_id = any(v_lineage);

  perform set_config('aitask.delete_plan', '', true);
  perform set_config('aitask.month_edit', '', true);
  perform set_config('aitask.command_type', coalesce(v_command, ''), true);
  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  return jsonb_build_object('ok', true, 'plans', cardinality(v_lineage), 'months', cardinality(v_cycles));
end;
$$;

revoke all on function public.aitask_delete_client_plan(text, text) from public, anon;
grant execute on function public.aitask_delete_client_plan(text, text) to authenticated;

-- 2.
create index if not exists aitask_tutorial_feedback_auth_user_id_idx
  on public.aitask_tutorial_feedback(auth_user_id);
