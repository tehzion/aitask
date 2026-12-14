-- A past month in Plan History can be edited until 7 days after it ends
-- (client feedback, 14 Dec 2026). After that changing its dates or removing
-- it is refused, except for a Project Manager (plan management with price
-- access, as in aitask_require_plan_editor) or a super admin, who can still
-- edit past months. In practice this locks HODs out of old months. Days
-- follow the workspace's Malaysian business calendar. Add-ons (PM-only),
-- payments, comments, deliveries and tasks are not affected.
--
-- Redefines aitask_lock_month_for_edit (20261212100000) with the extra
-- check; nothing else changes.

create or replace function private.aitask_require_month_edit_window(p_workspace_id text, p_month jsonb)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_period_end text := p_month ->> 'periodEnd';
begin
  if private.aitask_is_super_admin(p_workspace_id)
    or (private.aitask_has_permission(p_workspace_id, 'manageClientPlans')
      and private.aitask_has_permission(p_workspace_id, 'viewServicePrices')) then
    return;
  end if;
  if coalesce(v_period_end, '') ~ '^\d{4}-\d{2}-\d{2}$' and pg_input_is_valid(v_period_end, 'date')
    and v_period_end::date + 7 < (now() at time zone 'Asia/Kuala_Lumpur')::date then
    raise check_violation using message = 'This month ended more than 7 days ago and is locked. Ask a Project Manager to change it.';
  end if;
end;
$$;

revoke all on function private.aitask_require_month_edit_window(text, jsonb) from public, anon, authenticated;

-- Checks the caller may correct this month, that it is still inside its
-- edit window, and locks it. Returns the month.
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
  perform private.aitask_require_month_edit_window(p_workspace_id, v_data);
  return v_data;
end;
$$;

revoke all on function private.aitask_lock_month_for_edit(text, text) from public, anon, authenticated;
