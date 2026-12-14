-- A past month in Plan History can be edited until 7 days after it ends
-- (client feedback, 14 Dec 2026). After that its dates, its removal and its
-- add-ons are locked; only a super admin can still change them. Days follow
-- the workspace's Malaysian business calendar. Payments, comments and
-- deliveries are not affected.
--
-- Redefines aitask_lock_month_for_edit (20261212100000) and the add-on
-- commands (20261214100000) with the extra check; nothing else changes.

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
  if private.aitask_is_super_admin(p_workspace_id) then
    return;
  end if;
  if coalesce(v_period_end, '') ~ '^\d{4}-\d{2}-\d{2}$' and pg_input_is_valid(v_period_end, 'date')
    and v_period_end::date + 7 < (now() at time zone 'Asia/Kuala_Lumpur')::date then
    raise check_violation using message = 'This month ended more than 7 days ago and is locked. Ask a super admin to change it.';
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

create or replace function public.aitask_add_month_addon(p_workspace_id text, p_cycle_id text, p_item jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cycle public.aitask_entities%rowtype;
  v_item jsonb;
  v_items jsonb;
  v_command text := current_setting('aitask.command_type', true);
begin
  select * into v_cycle from public.aitask_entities
  where workspace_id = p_workspace_id and entity_type = 'service_cycle' and entity_id = p_cycle_id
  for update;
  if v_cycle.entity_id is null or v_cycle.data ? 'planDeletedAt' then
    raise check_violation using message = 'Month not found.';
  end if;
  perform private.aitask_require_plan_editor(p_workspace_id, v_cycle.client_id);
  perform private.aitask_require_month_edit_window(p_workspace_id, v_cycle.data);
  if jsonb_typeof(p_item) is distinct from 'object' then
    raise check_violation using message = 'Every service item needs a name and unit.';
  end if;
  v_item := p_item || jsonb_build_object('oneOff', true,
    'id', coalesce(nullif(btrim(coalesce(p_item ->> 'id', '')), ''), 'ADDON-' || replace(gen_random_uuid()::text, '-', '')));
  v_items := private.aitask_clean_service_items(coalesce(v_cycle.data -> 'serviceItems', '[]'::jsonb) || jsonb_build_array(v_item));

  perform set_config('aitask.command_type', 'service_cycle.addon', true);
  perform set_config('aitask.month_edit', 'allowed', true);
  perform private.aitask_set_month_services(p_workspace_id, p_cycle_id, v_items,
    coalesce(v_cycle.data ->> 'discountType', 'none'), coalesce((v_cycle.data ->> 'discountValue')::bigint, 0),
    coalesce((v_cycle.data ->> 'taxRateBps')::integer, 0));
  perform set_config('aitask.month_edit', '', true);
  perform set_config('aitask.command_type', coalesce(v_command, ''), true);
  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  return jsonb_build_object('ok', true, 'itemId', v_item ->> 'id');
end;
$$;

revoke all on function public.aitask_add_month_addon(text, text, jsonb) from public, anon;
grant execute on function public.aitask_add_month_addon(text, text, jsonb) to authenticated;

create or replace function public.aitask_remove_month_addon(p_workspace_id text, p_cycle_id text, p_item_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cycle public.aitask_entities%rowtype;
  v_items jsonb;
  v_command text := current_setting('aitask.command_type', true);
begin
  select * into v_cycle from public.aitask_entities
  where workspace_id = p_workspace_id and entity_type = 'service_cycle' and entity_id = p_cycle_id
  for update;
  if v_cycle.entity_id is null or v_cycle.data ? 'planDeletedAt' then
    raise check_violation using message = 'Month not found.';
  end if;
  perform private.aitask_require_plan_editor(p_workspace_id, v_cycle.client_id);
  perform private.aitask_require_month_edit_window(p_workspace_id, v_cycle.data);
  if not exists (
    select 1 from jsonb_array_elements(coalesce(v_cycle.data -> 'serviceItems', '[]'::jsonb)) item
    where item ->> 'id' = p_item_id and coalesce((item ->> 'oneOff')::boolean, false)
  ) then
    raise check_violation using message = 'Only an add-on can be removed from a month.';
  end if;
  select coalesce(jsonb_agg(item), '[]'::jsonb) into v_items
  from jsonb_array_elements(v_cycle.data -> 'serviceItems') item
  where item ->> 'id' <> p_item_id;
  if jsonb_array_length(v_items) = 0 then
    raise check_violation using message = 'A month needs at least one service.';
  end if;

  perform set_config('aitask.command_type', 'service_cycle.addon', true);
  perform set_config('aitask.month_edit', 'allowed', true);
  perform private.aitask_set_month_services(p_workspace_id, p_cycle_id, v_items,
    coalesce(v_cycle.data ->> 'discountType', 'none'), coalesce((v_cycle.data ->> 'discountValue')::bigint, 0),
    coalesce((v_cycle.data ->> 'taxRateBps')::integer, 0));
  perform set_config('aitask.month_edit', '', true);
  perform set_config('aitask.command_type', coalesce(v_command, ''), true);
  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.aitask_remove_month_addon(text, text, text) from public, anon;
grant execute on function public.aitask_remove_month_addon(text, text, text) to authenticated;
