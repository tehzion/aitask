-- Plan History months can be corrected (client feedback, 12 Dec 2026).
--
-- A PM, HOD or super admin may change any month's start and end dates, or
-- remove a month from Plan History. Removing hides the month (status
-- Cancelled) and keeps it in the records; its deliveries, tasks and month
-- comments move to the month you keep. A month with a payment recorded cannot
-- be removed. Months of one plan, and of its revisions, may not overlap.
--
-- Redefines the published-month price guard from
-- 20261209120000_early_next_month_plans.sql.

create or replace function private.aitask_guard_published_cycle_pricing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cycle public.aitask_entities%rowtype;
  v_client_id text;
  v_frozen text[] := array[
    'serviceItems', 'addonSnapshots', 'discountType', 'discountValue',
    'taxRateBps', 'currency', 'planId', 'planRevision', 'pricingSnapshotId',
    'periodStart', 'periodEnd'
  ];
  v_key text;
begin
  if tg_op = 'UPDATE' and new.entity_type = 'service_cycle' then
    if coalesce(old.data ->> 'publishedAt', '') <> '' then
      if old.data ? 'addonSnapshots' and not (new.data ? 'addonSnapshots') then
        new.data := jsonb_set(new.data, '{addonSnapshots}', old.data -> 'addonSnapshots');
      end if;
      foreach v_key in array v_frozen loop
        -- The month job may end a running month early when the next month's
        -- plan starts inside it; only its end date moves, and only earlier.
        if v_key = 'periodEnd'
          and current_setting('aitask.shorten_running_month', true) = old.entity_id
          and (new.data ->> 'periodEnd')::date < (old.data ->> 'periodEnd')::date
          and (new.data ->> 'periodEnd')::date >= (old.data ->> 'periodStart')::date then
          continue;
        end if;
        -- A month's dates may be corrected from Plan History; the price stays.
        if v_key in ('periodStart', 'periodEnd')
          and current_setting('aitask.edit_month_dates', true) = old.entity_id then
          continue;
        end if;
        if new.data -> v_key is distinct from old.data -> v_key then
          raise check_violation using message = 'A published service cycle keeps its frozen price terms.';
        end if;
      end loop;
    end if;
    return new;
  end if;

  if old.entity_type = 'service_pricing_snapshot' and old.data ->> 'parentType' = 'service_cycle' then
    if tg_op = 'UPDATE'
      and (new.data - 'updatedAt' - 'version') is distinct from (old.data - 'updatedAt' - 'version') then
      raise check_violation using message = 'A service cycle pricing snapshot cannot be changed after creation.';
    end if;
    if tg_op = 'DELETE' then
      select cycle.* into v_cycle
      from public.aitask_entities cycle
      where cycle.workspace_id = old.workspace_id
        and cycle.entity_type = 'service_cycle'
        and cycle.entity_id = old.data ->> 'parentId';
      if coalesce(v_cycle.data ->> 'publishedAt', '') <> '' then
        v_client_id := coalesce(v_cycle.client_id, v_cycle.data ->> 'clientId');
        if v_client_id is not null
          and coalesce(old.client_id, old.data ->> 'clientId', v_client_id) = v_client_id
          and current_setting('aitask.cascade_delete', true) = 'true'
          and current_setting('aitask.command_type', true) = 'client.delete'
          and current_setting('aitask.authorized_client_delete', true) = jsonb_build_object(
            'workspace', old.workspace_id,
            'client', v_client_id,
            'actor', private.aitask_member_id(old.workspace_id)
          )::text then
          return old;
        end if;
        raise check_violation using message = 'A published service cycle keeps its frozen pricing snapshot.';
      end if;
    end if;
  end if;
  return coalesce(new, old);
end;
$$;

revoke all on function private.aitask_guard_published_cycle_pricing() from public, anon, authenticated;

-- An HOD counts as Staff in the Staff service-write guard, which lets Staff
-- change only a month's status and a delivery's progress. The Plan History
-- month commands below check the caller themselves and set aitask.month_edit
-- while they write. Redefines the guard from 20260923130000_task_guard_fixes.sql.
create or replace function private.aitask_guard_scoped_staff_service_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace_id text := coalesce(new.workspace_id, old.workspace_id);
  v_entity_type text := coalesce(new.entity_type, old.entity_type);
  v_actor_id text := private.aitask_member_id(v_workspace_id);
  v_expected_cycle_status text;
  v_cycle_id text;
  v_client_id text;
begin
  if v_entity_type not in ('service_cycle', 'deliverable', 'cycle_comment') then
    return coalesce(new, old);
  end if;
  -- Plan History month commands check the caller themselves (PM or HOD).
  if current_setting('aitask.month_edit', true) = 'allowed' then
    return coalesce(new, old);
  end if;
  if private.aitask_member_role(v_workspace_id) is distinct from 'Staff'
    or private.aitask_has_permission(v_workspace_id, 'manageServiceCycles') then
    return coalesce(new, old);
  end if;

  if v_entity_type = 'service_cycle' then
    if tg_op <> 'UPDATE'
      or (old.data - array['status', 'publishedAt', 'updatedAt']::text[])
        is distinct from (new.data - array['status', 'publishedAt', 'updatedAt']::text[]) then
      raise check_violation using message = 'Staff cannot administer service cycles.';
    end if;

    select case
      when count(*) > 0 and bool_and(deliverable.data ->> 'status' = 'Delivered') then 'Completed'
      when old.data ->> 'status' = 'Completed' then 'Published'
      else null
    end into v_expected_cycle_status
    from public.aitask_entities deliverable
    where deliverable.workspace_id = v_workspace_id
      and deliverable.entity_type = 'deliverable'
      and deliverable.cycle_id = old.entity_id;
    if v_expected_cycle_status is null or new.data ->> 'status' <> v_expected_cycle_status then
      raise check_violation using message = 'Staff cannot publish or manually change service cycles.';
    end if;
    return new;
  end if;

  if v_entity_type = 'deliverable' then
    if tg_op <> 'UPDATE'
      or (
        not private.aitask_has_permission(v_workspace_id, 'editTasks')
        and (old.data - array['status', 'deliveredAt', 'updatedAt']::text[])
          is distinct from (new.data - array['status', 'deliveredAt', 'updatedAt']::text[])
      )
      or (
        private.aitask_has_permission(v_workspace_id, 'editTasks')
        and (old.data - array['status', 'taskIds', 'deliveredAt', 'updatedAt']::text[])
          is distinct from (new.data - array['status', 'taskIds', 'deliveredAt', 'updatedAt']::text[])
      )
      or new.data ->> 'status' not in ('Planned', 'In Progress', 'Ready', 'Delivered') then
      raise check_violation using message = 'Staff may update deliverable execution fields only.';
    end if;
    return new;
  end if;

  if v_entity_type = 'cycle_comment' then
    v_cycle_id := coalesce(new.data ->> 'cycleId', old.data ->> 'cycleId');
    v_client_id := coalesce(new.data ->> 'clientId', old.data ->> 'clientId');
    if not exists (
      select 1
      from public.aitask_entities cycle
      where cycle.workspace_id = v_workspace_id
        and cycle.entity_type = 'service_cycle'
        and cycle.entity_id = v_cycle_id
        and cycle.client_id = v_client_id
    ) then
      raise check_violation using message = 'Cycle comment scope is invalid.';
    end if;

    if tg_op = 'INSERT' then
      if new.data ->> 'userId' <> v_actor_id
        or btrim(coalesce(new.data ->> 'text', '')) = ''
        or length(new.data ->> 'text') > 10000
        or new.data ->> 'visibility' not in ('internal', 'client-visible') then
        raise check_violation using message = 'Staff comments must be valid and owned by the signed-in member.';
      end if;
      return new;
    elsif tg_op = 'UPDATE' then
      if old.data ->> 'userId' <> v_actor_id
        or new.data ->> 'userId' <> v_actor_id
        or (old.data - array['attachments', 'updatedAt']::text[])
          is distinct from (new.data - array['attachments', 'updatedAt']::text[])
        or jsonb_typeof(coalesce(new.data -> 'attachments', '[]'::jsonb)) <> 'array' then
        raise check_violation using message = 'Staff may update attachments on their own cycle comments only.';
      end if;
      return new;
    end if;
  end if;

  raise check_violation using message = 'Staff cannot create or delete service-management records.';
end;
$$;

revoke all on function private.aitask_guard_scoped_staff_service_write() from public, anon, authenticated;

-- A plan and its revisions (linked by supersedesPlanId) form one line of months.
create or replace function private.aitask_plan_lineage(p_workspace_id text, p_plan_id text)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  with recursive lineage(plan_id) as (
    select p_plan_id
    union
    select plan.entity_id
    from public.aitask_entities plan
    join lineage on plan.workspace_id = p_workspace_id
      and plan.entity_type = 'client_plan'
      and (plan.data ->> 'supersedesPlanId' = lineage.plan_id
        or plan.entity_id = (
          select linked.data ->> 'supersedesPlanId' from public.aitask_entities linked
          where linked.workspace_id = p_workspace_id and linked.entity_type = 'client_plan'
            and linked.entity_id = lineage.plan_id))
  )
  select coalesce(array_agg(plan_id), array[]::text[]) from lineage where plan_id is not null;
$$;

revoke all on function private.aitask_plan_lineage(text, text) from public, anon, authenticated;

-- Checks the caller may correct this month and locks it. Returns the month.
create or replace function private.aitask_lock_month_for_edit(p_workspace_id text, p_cycle_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member_id text := private.aitask_member_id(p_workspace_id);
  v_data jsonb;
  v_client_id text;
begin
  if v_member_id is null
    or private.aitask_member_role(p_workspace_id) is not distinct from 'Client'
    or not (
      private.aitask_is_super_admin(p_workspace_id)
      or private.aitask_has_permission(p_workspace_id, 'manageClientPlans')
      or private.aitask_has_permission(p_workspace_id, 'manageServiceCycles')
      or private.aitask_is_hod(p_workspace_id)
    ) then
    raise insufficient_privilege using message = 'Only a Project Manager or HOD can change months in Plan History.';
  end if;

  select cycle.data, cycle.client_id into v_data, v_client_id
  from public.aitask_entities cycle
  where cycle.workspace_id = p_workspace_id
    and cycle.entity_type = 'service_cycle'
    and cycle.entity_id = p_cycle_id
  for update;

  if v_data is null or not private.aitask_can_access_service_client(p_workspace_id, v_client_id) then
    raise insufficient_privilege using message = 'This company is outside your portfolio.';
  end if;
  if v_data ->> 'status' = 'Cancelled' then
    raise check_violation using message = 'This month has been removed.';
  end if;
  return v_data;
end;
$$;

revoke all on function private.aitask_lock_month_for_edit(text, text) from public, anon, authenticated;

-- After a month changes, the running plan continues the day after its last month.
create or replace function private.aitask_realign_next_month(p_workspace_id text, p_plan_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lineage text[] := private.aitask_plan_lineage(p_workspace_id, p_plan_id);
  v_last date;
begin
  select max((cycle.data ->> 'periodEnd')::date) into v_last
  from public.aitask_entities cycle
  where cycle.workspace_id = p_workspace_id
    and cycle.entity_type = 'service_cycle'
    and cycle.data ->> 'planId' = any(v_lineage)
    and coalesce(cycle.data ->> 'status', 'Draft') <> 'Cancelled';
  if v_last is null then return; end if;
  update public.aitask_entities plan
  set data = jsonb_set(plan.data, '{nextCycleStart}', to_jsonb((v_last + 1)::text))
  where plan.workspace_id = p_workspace_id
    and plan.entity_type = 'client_plan'
    and plan.entity_id = any(v_lineage)
    and plan.data ->> 'status' = 'Active'
    and plan.data ->> 'nextCycleStart' is distinct from (v_last + 1)::text;
end;
$$;

revoke all on function private.aitask_realign_next_month(text, text) from public, anon, authenticated;

create or replace function public.aitask_update_service_month_dates(
  p_workspace_id text,
  p_cycle_id text,
  p_period_start text,
  p_period_end text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_lineage text[];
  v_now text := to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_command text := current_setting('aitask.command_type', true);
begin
  v_old := private.aitask_lock_month_for_edit(p_workspace_id, p_cycle_id);

  if coalesce(p_period_start, '') !~ '^\d{4}-\d{2}-\d{2}$' or not pg_input_is_valid(p_period_start, 'date')
    or coalesce(p_period_end, '') !~ '^\d{4}-\d{2}-\d{2}$' or not pg_input_is_valid(p_period_end, 'date') then
    raise check_violation using message = 'Choose a valid start and end date for this month.';
  end if;
  if p_period_end::date < p_period_start::date then
    raise check_violation using message = 'The month cannot end before it starts.';
  end if;
  if p_period_end::date - p_period_start::date > 366 then
    raise check_violation using message = 'A month can cover at most one year.';
  end if;
  if v_old ->> 'periodStart' = p_period_start and v_old ->> 'periodEnd' = p_period_end then
    return jsonb_build_object('ok', true, 'changed', false);
  end if;

  v_lineage := private.aitask_plan_lineage(p_workspace_id, v_old ->> 'planId');
  if exists (
    select 1 from public.aitask_entities other
    where other.workspace_id = p_workspace_id
      and other.entity_type = 'service_cycle'
      and other.entity_id <> p_cycle_id
      and other.data ->> 'planId' = any(v_lineage)
      and coalesce(other.data ->> 'status', 'Draft') <> 'Cancelled'
      and (other.data ->> 'periodStart')::date <= p_period_end::date
      and (other.data ->> 'periodEnd')::date >= p_period_start::date
  ) then
    raise check_violation using message = 'These dates overlap another month of this plan. Change or remove that month first.';
  end if;

  perform set_config('aitask.command_type', 'service_cycle.month_edit', true);
  perform set_config('aitask.month_edit', 'allowed', true);
  perform set_config('aitask.edit_month_dates', p_cycle_id, true);
  update public.aitask_entities
  set data = data || jsonb_build_object('periodStart', p_period_start, 'periodEnd', p_period_end, 'updatedAt', v_now)
  where workspace_id = p_workspace_id and entity_type = 'service_cycle' and entity_id = p_cycle_id;
  perform set_config('aitask.edit_month_dates', '', true);

  perform private.aitask_realign_next_month(p_workspace_id, v_old ->> 'planId');
  perform set_config('aitask.month_edit', '', true);
  perform set_config('aitask.command_type', coalesce(v_command, ''), true);

  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  return jsonb_build_object('ok', true, 'changed', true);
end;
$$;

revoke all on function public.aitask_update_service_month_dates(text, text, text, text) from public, anon;
grant execute on function public.aitask_update_service_month_dates(text, text, text, text) to authenticated;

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
