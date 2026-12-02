begin;

-- Plan date corrections are independent of monthly cycle and pricing records.
create function private.aitask_validate_client_plan_dates()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start text := new.data ->> 'startDate';
  v_end text := nullif(new.data ->> 'contractEndDate', '');
  v_billing_day text := new.data ->> 'billingDay';
  v_contract_start text;
begin
  if old.data ->> 'startDate' is distinct from v_start
    and (coalesce(v_start, '') !~ '^\d{4}-\d{2}-\d{2}$' or not pg_input_is_valid(v_start, 'date')) then
    raise check_violation using message = 'Choose a valid service start date.';
  end if;
  if old.data ->> 'billingDay' is distinct from v_billing_day
    and (coalesce(v_billing_day, '') !~ '^([1-9]|[12][0-9]|3[01])$') then
    raise check_violation using message = 'Billing day must be a whole number from 1 to 31.';
  end if;
  if v_end is null or (v_start is not distinct from old.data ->> 'startDate'
    and v_end is not distinct from nullif(old.data ->> 'contractEndDate', '')) then
    return new;
  end if;
  if v_end !~ '^\d{4}-\d{2}-\d{2}$' or not pg_input_is_valid(v_end, 'date') then
    raise check_violation using message = 'Choose a valid contract end date.';
  end if;

  with recursive revisions(id, data, visited) as (
    select new.entity_id, new.data, array[new.entity_id]
    union all
    select parent.entity_id, parent.data, revisions.visited || parent.entity_id
    from revisions
    join public.aitask_entities parent
      on parent.workspace_id = new.workspace_id
      and parent.entity_type = 'client_plan'
      and parent.entity_id = revisions.data ->> 'supersedesPlanId'
      and parent.client_id = new.data ->> 'clientId'
      and not (parent.entity_id = any(revisions.visited))
  )
  select data ->> 'startDate' into v_contract_start
  from revisions order by cardinality(visited) desc limit 1;

  if v_contract_start ~ '^\d{4}-\d{2}-\d{2}$' and v_end < v_contract_start then
    raise check_violation using message = 'Contract end date cannot be before the start date.';
  end if;
  return new;
end;
$$;

revoke all on function private.aitask_validate_client_plan_dates() from public, anon, authenticated;

create trigger aitask_validate_client_plan_dates
before update of data on public.aitask_entities
for each row
when (old.entity_type = 'client_plan' and new.entity_type = 'client_plan'
  and (old.data ->> 'startDate' is distinct from new.data ->> 'startDate'
    or old.data ->> 'billingDay' is distinct from new.data ->> 'billingDay'
    or nullif(old.data ->> 'contractEndDate', '') is distinct from nullif(new.data ->> 'contractEndDate', '')))
execute function private.aitask_validate_client_plan_dates();

-- Project only the company’s plan date edits from the immutable audit history.
-- This keeps the underlying audit rows and actor snapshots private.
create function private.aitask_plan_date_activity(p_workspace_id text, p_client_id text)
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
    or not private.aitask_has_permission(p_workspace_id, 'manageClientPlans')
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

revoke all on function private.aitask_plan_date_activity(text, text) from public, anon, authenticated;
grant execute on function private.aitask_plan_date_activity(text, text) to authenticated;

create function public.aitask_get_plan_date_activity(p_workspace_id text, p_client_id text)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select private.aitask_plan_date_activity(p_workspace_id, p_client_id);
$$;

revoke all on function public.aitask_get_plan_date_activity(text, text) from public, anon, authenticated;
grant execute on function public.aitask_get_plan_date_activity(text, text) to authenticated;

commit;
