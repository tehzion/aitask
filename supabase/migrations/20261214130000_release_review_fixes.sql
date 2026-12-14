-- Fixes from the release review (14 Dec 2026).
--
-- 1. A removed (Cancelled) month or a deleted plan's month no longer holds
--    its start date. The one-month-per-start-date rule now covers only months
--    in use, so a plan made again after a mistaken one was deleted can start
--    on the same date, and the month job can make a month again where one was
--    removed (it skips a start date already in use, and skipped those too).
-- 2. Removing a month: the month that keeps its deliveries, tasks and
--    comments must also be inside its 7-day edit window for the caller
--    (20261214120000), so an HOD cannot move work into a locked month.
--    Redefines aitask_remove_service_month (20261212100000) with that check.
-- 3. Workspace changes: notifications do not count toward the 300-change
--    limit, as they are not in the change list. Redefines
--    aitask_entity_changes (20261212110000) with that count.
-- 4. Deleting a plan deletes only that plan, and any next-month plan copied
--    from it that has not started, with their months. Earlier versions of the
--    plan keep their months, and a payment on them does not block the delete.
--    Redefines aitask_delete_client_plan (20261214100000) with that scope.

-- 1.
drop index if exists public.aitask_service_cycle_period_uidx;
create unique index aitask_service_cycle_period_uidx
  on public.aitask_entities(workspace_id, client_id, period_start)
  where entity_type = 'service_cycle'
    and coalesce(data ->> 'status', '') <> 'Cancelled'
    and not (data ? 'planDeletedAt');

-- 2.
create or replace function public.aitask_remove_service_month(
  p_workspace_id text,
  p_cycle_id text,
  p_move_to_cycle_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_target jsonb;
  v_target_id text := nullif(btrim(coalesce(p_move_to_cycle_id, '')), '');
  v_lineage text[];
  v_now text := to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_command text := current_setting('aitask.command_type', true);
  v_has_work boolean;
begin
  v_old := private.aitask_lock_month_for_edit(p_workspace_id, p_cycle_id);

  if exists (
    select 1 from public.aitask_entities payment
    where payment.workspace_id = p_workspace_id
      and payment.entity_type = 'service_cycle_payment'
      and payment.data ->> 'cycleId' = p_cycle_id
      and payment.data ->> 'voidedAt' is null
  ) then
    raise check_violation using message = 'This month has a payment recorded. Void the payment before removing the month.';
  end if;

  v_has_work := exists (
    select 1 from public.aitask_entities item
    where item.workspace_id = p_workspace_id
      and ((item.entity_type in ('deliverable', 'cycle_comment') and item.cycle_id = p_cycle_id)
        or (item.entity_type = 'task' and item.data ->> 'serviceCycleId' = p_cycle_id))
  );

  if v_target_id is not null then
    if v_target_id = p_cycle_id then
      raise check_violation using message = 'Choose another month to keep.';
    end if;
    v_lineage := private.aitask_plan_lineage(p_workspace_id, v_old ->> 'planId');
    select cycle.data into v_target
    from public.aitask_entities cycle
    where cycle.workspace_id = p_workspace_id
      and cycle.entity_type = 'service_cycle'
      and cycle.entity_id = v_target_id
      and cycle.data ->> 'planId' = any(v_lineage)
      and coalesce(cycle.data ->> 'status', 'Draft') not in ('Cancelled', 'Completed')
    for update;
    if v_target is null then
      raise check_violation using message = 'Choose an open month of this plan to keep.';
    end if;
    -- The month that keeps the work must still be open for this caller to change.
    perform private.aitask_require_month_edit_window(p_workspace_id, v_target);
  elsif v_has_work then
    raise check_violation using message = 'Choose the month that keeps this month''s deliveries and tasks.';
  end if;

  perform set_config('aitask.command_type', 'service_cycle.month_edit', true);
  perform set_config('aitask.month_edit', 'allowed', true);

  if v_target_id is not null then
    update public.aitask_entities
    set data = data || jsonb_build_object('cycleId', v_target_id, 'updatedAt', v_now)
    where workspace_id = p_workspace_id
      and entity_type in ('deliverable', 'cycle_comment')
      and cycle_id = p_cycle_id;
    update public.aitask_entities
    set data = data || jsonb_build_object('serviceCycleId', v_target_id, 'updatedAt', v_now)
    where workspace_id = p_workspace_id
      and entity_type = 'task'
      and data ->> 'serviceCycleId' = p_cycle_id;
  end if;

  update public.aitask_entities
  set data = data || jsonb_build_object('status', 'Cancelled', 'updatedAt', v_now)
  where workspace_id = p_workspace_id and entity_type = 'service_cycle' and entity_id = p_cycle_id;

  perform private.aitask_realign_next_month(p_workspace_id, v_old ->> 'planId');
  perform set_config('aitask.month_edit', '', true);
  perform set_config('aitask.command_type', coalesce(v_command, ''), true);

  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  return jsonb_build_object('ok', true, 'movedTo', v_target_id);
end;
$$;

revoke all on function public.aitask_remove_service_month(text, text, text) from public, anon;
grant execute on function public.aitask_remove_service_month(text, text, text) to authenticated;

-- 3.
create or replace function public.aitask_entity_changes(p_workspace_id text, p_since timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_count integer;
  v_full boolean;
  v_changes jsonb;
begin
  if private.aitask_member_id(p_workspace_id) is null
    or private.aitask_member_role(p_workspace_id) is not distinct from 'Client' then
    raise insufficient_privilege using message = 'Only team members can read workspace changes.';
  end if;
  if p_since is null or p_since < v_now - interval '1 day' or p_since > v_now + interval '5 minutes' then
    return jsonb_build_object('asOf', v_now, 'full', true);
  end if;

  select
    count(*) filter (where history.entity_type <> 'notification'),
    coalesce(bool_or(
      history.entity_type in ('project', 'client', 'custom_role', 'member')
      or (history.entity_type = 'task' and (
        history.action in ('insert', 'delete')
        or history.changed_fields && array[
          'assignedTo', 'secondaryAssigneeId', 'responsibleHodId', 'assignmentState',
          'projectId', 'clientId', 'clientName', 'department', 'createdBy', 'assignedBy', 'visibility'
        ]::text[]
      ))
    ), false),
    coalesce(jsonb_agg(distinct jsonb_build_object('type', history.entity_type, 'id', history.entity_id))
      filter (where history.entity_type <> 'notification'), '[]'::jsonb)
  into v_count, v_full, v_changes
  from public.aitask_entity_history history
  where history.workspace_id = p_workspace_id
    and history.occurred_at > p_since;

  if v_full or v_count > 300 then
    return jsonb_build_object('asOf', v_now, 'full', true);
  end if;
  return jsonb_build_object('asOf', v_now, 'full', false, 'changes', v_changes);
end;
$$;

revoke all on function public.aitask_entity_changes(text, timestamptz) from public, anon;
grant execute on function public.aitask_entity_changes(text, timestamptz) to authenticated;

-- 4.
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
  set data = data || v_mark || case when data ->> 'status' in ('Active', 'Paused')
    then jsonb_build_object('status', 'Ended') else '{}'::jsonb end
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
