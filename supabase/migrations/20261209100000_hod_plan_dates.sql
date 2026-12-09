-- Plan dates for PMs and HODs (client feedback, 9 Dec 2026).
--
-- Plans stay a PM job: an HOD still cannot add, change or activate a plan.
-- An HOD may correct a running, paused or ended plan's dates (start date,
-- billing day, contract end) for a company they work on, and the company's
-- PMs are told. Drafts stay with the PM.

create or replace function public.aitask_update_client_plan_dates(
  p_workspace_id text,
  p_plan_id text,
  p_start_date text,
  p_billing_day integer,
  p_contract_end_date text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member_id text := private.aitask_member_id(p_workspace_id);
  v_is_hod boolean := private.aitask_is_hod(p_workspace_id);
  v_member_name text;
  v_old jsonb;
  v_data jsonb;
  v_client_id text;
  v_end text := nullif(btrim(coalesce(p_contract_end_date, '')), '');
  v_now text := to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_changes text[] := array[]::text[];
  v_recipient text;
  v_notification_id text;
  v_server_notification text;
begin
  if v_member_id is null
    or private.aitask_member_role(p_workspace_id) is not distinct from 'Client'
    or not (
      private.aitask_is_super_admin(p_workspace_id)
      or private.aitask_has_permission(p_workspace_id, 'manageClientPlans')
      or v_is_hod
    ) then
    raise insufficient_privilege using message = 'Only a Project Manager or HOD can change plan dates.';
  end if;

  select plan.data, plan.client_id into v_old, v_client_id
  from public.aitask_entities plan
  where plan.workspace_id = p_workspace_id
    and plan.entity_type = 'client_plan'
    and plan.entity_id = p_plan_id
  for update;

  if v_old is null or not private.aitask_can_access_service_client(p_workspace_id, v_client_id) then
    raise insufficient_privilege using message = 'This company is outside your portfolio.';
  end if;
  if coalesce(v_old ->> 'status', 'Draft') = 'Draft' then
    raise check_violation using message = 'Edit the dates on the draft plan.';
  end if;
  if coalesce(p_start_date, '') !~ '^\d{4}-\d{2}-\d{2}$' or not pg_input_is_valid(p_start_date, 'date') then
    raise check_violation using message = 'Choose a valid service start date.';
  end if;
  if p_billing_day is null or p_billing_day not between 1 and 31 then
    raise check_violation using message = 'Billing day must be a whole number from 1 to 31.';
  end if;
  if v_end is not null and (v_end !~ '^\d{4}-\d{2}-\d{2}$' or not pg_input_is_valid(v_end, 'date')) then
    raise check_violation using message = 'Choose a valid contract end date.';
  end if;

  if v_old ->> 'startDate' is distinct from p_start_date then v_changes := array_append(v_changes, 'start date'); end if;
  if v_old ->> 'billingDay' is distinct from p_billing_day::text then v_changes := array_append(v_changes, 'billing day'); end if;
  if nullif(v_old ->> 'contractEndDate', '') is distinct from v_end then v_changes := array_append(v_changes, 'contract end'); end if;
  if cardinality(v_changes) = 0 then
    return jsonb_build_object('ok', true, 'changed', false);
  end if;

  -- Only the three date fields move; everything else in the plan stays as it was.
  v_data := v_old || jsonb_build_object('startDate', p_start_date, 'billingDay', p_billing_day, 'updatedAt', v_now);
  v_data := case when v_end is null then v_data - 'contractEndDate'
    else v_data || jsonb_build_object('contractEndDate', v_end) end;

  perform set_config('aitask.command_type', 'client_plan.dates', true);
  update public.aitask_entities
  set data = v_data
  where workspace_id = p_workspace_id and entity_type = 'client_plan' and entity_id = p_plan_id;

  -- An HOD's change is announced to the company's PMs.
  if v_is_hod and not private.aitask_is_super_admin(p_workspace_id) then
    select member.name into v_member_name
    from public.aitask_members member
    where member.workspace_id = p_workspace_id and member.id = v_member_id;
    v_server_notification := current_setting('aitask.server_notification', true);
    perform set_config('aitask.server_notification', 'true', true);
    for v_recipient in
      select distinct member.id
      from public.aitask_members member
      where member.workspace_id = p_workspace_id
        and member.role = 'Project Manager'
        and member.id <> v_member_id
        and (
          member.id = (
            select client.created_by from public.aitask_entities client
            where client.workspace_id = p_workspace_id and client.entity_type = 'client' and client.entity_id = v_client_id
          )
          or exists (
            select 1 from public.aitask_entities project
            where project.workspace_id = p_workspace_id
              and project.entity_type = 'project'
              and (project.parent_id = v_client_id or project.data ->> 'clientId' = v_client_id)
              and jsonb_typeof(project.data -> 'projectManagerIds') = 'array'
              and project.data -> 'projectManagerIds' ? member.id
          )
        )
    loop
      v_notification_id := 'N-plan-dates-' || p_plan_id || '-' || v_recipient || '-'
        || to_char(clock_timestamp() at time zone 'utc', 'YYYYMMDDHH24MISSMS');
      insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
      values (p_workspace_id, 'notification', v_notification_id, p_plan_id, jsonb_build_object(
        'id', v_notification_id,
        'targetUserId', v_recipient,
        'title', 'Plan Dates Updated',
        'message', left(coalesce(nullif(btrim(v_member_name), ''), 'An HOD'), 120) || ' changed the '
          || array_to_string(v_changes, ', ') || ' of "' || left(coalesce(v_old ->> 'name', 'the plan'), 160)
          || '" for ' || left(coalesce(nullif(btrim(v_old ->> 'clientName'), ''), 'a company'), 160) || '.',
        'route', jsonb_build_object('page', 'clients', 'entityId', v_client_id),
        'iconType', 'status',
        'category', 'status',
        'importance', 'informational',
        'isRead', false,
        'readByUserIds', '[]'::jsonb,
        'createdAt', v_now))
      on conflict (workspace_id, entity_type, entity_id) do nothing;
    end loop;
    perform set_config('aitask.server_notification', coalesce(v_server_notification, ''), true);
  end if;

  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  return jsonb_build_object('ok', true, 'changed', true);
end;
$$;
revoke all on function public.aitask_update_client_plan_dates(text, text, text, integer, text) from public, anon;
grant execute on function public.aitask_update_client_plan_dates(text, text, text, integer, text) to authenticated;

-- The plan's date history is shown to whoever may change the dates.
create or replace function private.aitask_plan_date_activity(p_workspace_id text, p_client_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_events jsonb;
begin
  if (select auth.uid()) is null
    or private.aitask_member_id(p_workspace_id) is null
    or private.aitask_member_role(p_workspace_id) = 'Client'
    or not (private.aitask_has_permission(p_workspace_id, 'manageClientPlans') or private.aitask_is_hod(p_workspace_id))
    or not private.aitask_can_access_service_client(p_workspace_id, p_client_id) then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
  end if;

  select coalesce(jsonb_agg(event.data order by event.occurred_at desc, event.id desc), '[]'::jsonb)
  into v_events
  from (
    select history.id, history.occurred_at, jsonb_build_object(
      'id', history.id,
      'planName', coalesce(history.after_data ->> 'name', plan.data ->> 'name', ''),
      'actorName', nullif(history.actor_snapshot ->> 'name', ''),
      'occurredAt', history.occurred_at,
      'changes', changes.data
    ) as data
    from public.aitask_entities plan
    join public.aitask_entity_history history
      on history.workspace_id = plan.workspace_id
      and history.entity_type = plan.entity_type and history.entity_id = plan.entity_id
    cross join lateral (
      select jsonb_agg(jsonb_build_object(
        'field', field,
        'before', nullif(history.before_data ->> field, ''),
        'after', nullif(history.after_data ->> field, '')
      ) order by position) as data
      from unnest(array['startDate', 'billingDay', 'contractEndDate']) with ordinality as fields(field, position)
      where nullif(history.before_data ->> field, '') is distinct from nullif(history.after_data ->> field, '')
    ) changes
    where plan.workspace_id = p_workspace_id and plan.entity_type = 'client_plan' and plan.client_id = p_client_id
      and history.action = 'update'
      and history.before_data ->> 'clientId' = p_client_id and history.after_data ->> 'clientId' = p_client_id
      and history.changed_fields && array['startDate', 'billingDay', 'contractEndDate']
      and changes.data is not null
  ) event;
  return jsonb_build_object('ok', true, 'events', v_events);
end;
$$;
