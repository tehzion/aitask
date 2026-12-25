-- Tighter server checks for signed-in people. No stored data is changed.

-- A. A "someone else saved first" reply may include the stored record only when the caller may change that record.
create or replace function private.aitask_conflict_current(p_workspace_id text, p_entity_type text, p_entity_id text, p_parent_id text, p_data jsonb)
returns jsonb language plpgsql stable security definer set search_path to '' as $f$
begin
  if private.aitask_member_id(p_workspace_id) is null
    or private.aitask_member_role(p_workspace_id) is not distinct from 'Client' then return null; end if;
  if private.aitask_is_super_admin(p_workspace_id) then return p_data; end if;
  if p_entity_type in ('client_plan','addon','service_pricing_snapshot','service_cycle','deliverable','cycle_comment') then
    if private.aitask_can_access_service_client(p_workspace_id, p_data ->> 'clientId')
      and (p_entity_type <> 'service_pricing_snapshot' or private.aitask_has_permission(p_workspace_id, 'viewServicePrices'))
    then return p_data; end if;
    return null;
  end if;
  if p_entity_type = 'service_package' then
    return case when private.aitask_has_permission(p_workspace_id, 'manageServiceCatalog') then p_data end;
  end if;
  if p_entity_type = 'service_workflow_template' then
    return case when private.aitask_has_permission(p_workspace_id, 'manageTaskTemplates') then p_data end;
  end if;
  if private.aitask_can_mutate_entity(p_workspace_id, 'update', p_entity_type, p_entity_id, p_parent_id, p_data, p_data) then return p_data; end if;
  return null;
end; $f$;
revoke all on function private.aitask_conflict_current(text,text,text,text,jsonb) from public, anon, authenticated;

do $patch$
declare
  v_def text;
  v_new text;
  v_fn text;
begin
  v_def := pg_get_functiondef('public.aitask_execute_command_legacy(text,uuid,text,jsonb)'::regprocedure);
  v_new := replace(v_def, '''current'', v_old_data', '''current'', private.aitask_conflict_current(p_workspace_id, v_entity_type, v_entity_id, v_old_parent_id, v_old_data)');
  if (length(v_def) - length(replace(v_def, '''current'', v_old_data', ''))) / length('''current'', v_old_data') <> 2 then raise exception 'Expected the known legacy command before applying this change'; end if;
  execute v_new;
  foreach v_fn in array array['public.aitask_execute_service_command(text,uuid,text,jsonb)','public.aitask_execute_service_command(text,uuid,text,jsonb,bigint)'] loop
    v_def := pg_get_functiondef(v_fn::regprocedure);
    if position('''current'',v_old)' in v_def) = 0 then raise exception 'Expected the known service command before applying this change'; end if;
    execute replace(v_def, '''current'',v_old)', '''current'',private.aitask_conflict_current(p_workspace_id,v_type,v_id,null,v_old))');
  end loop;

-- B. The author of a comment or decision is the signed-in person, and stays the author.
  v_def := pg_get_functiondef('private.aitask_can_mutate_entity_legacy(text,text,text,text,text,jsonb,jsonb)'::regprocedure);
  v_new := replace(v_def, E'when p_entity_type in (''comment'', ''approval'') then\n        v_creator = v_member_id\n',
    E'when p_entity_type in (''comment'', ''approval'') then\n        p_new_data ->> ''userId'' = v_member_id\n        and coalesce(p_new_data ->> ''createdBy'', v_member_id) = v_member_id\n');
  if v_new = v_def then raise exception 'Expected the known insert rule before applying this change'; end if;
  v_def := v_new;
  v_new := replace(v_def, E'when p_entity_type in (''comment'', ''approval'') then v_creator = v_member_id and v_role <> ''Client''\n      when p_entity_type = ''client''',
    E'when p_entity_type in (''comment'', ''approval'') then coalesce(p_old_data ->> ''userId'', p_old_data ->> ''createdBy'') = v_member_id and v_role <> ''Client''\n      when p_entity_type = ''client''');
  if v_new = v_def then raise exception 'Expected the known delete rule before applying this change'; end if;
  v_def := v_new;
  v_new := replace(v_def, E'when p_entity_type in (''comment'', ''approval'') then v_creator = v_member_id and v_role <> ''Client''\n    when',
    E'when p_entity_type in (''comment'', ''approval'') then v_role <> ''Client''\n      and coalesce(p_old_data ->> ''userId'', p_old_data ->> ''createdBy'') = v_member_id\n      and p_new_data -> ''userId'' is not distinct from p_old_data -> ''userId''\n      and p_new_data -> ''createdBy'' is not distinct from p_old_data -> ''createdBy''\n    when');
  if v_new = v_def then raise exception 'Expected the known update rule before applying this change'; end if;
  execute v_new;

-- C. A client may comment only on work that is shown to clients.
  v_def := pg_get_functiondef('private.aitask_client_command_allowed(text,text,jsonb)'::regprocedure);
  v_new := replace(v_def, 'and v_child_data ->> ''id'' = v_child_operation ->> ''entityId''', E'and coalesce(v_old_task ->> ''visibility'', ''client-visible'') = ''client-visible''\n      and v_child_data ->> ''id'' = v_child_operation ->> ''entityId''');
  if v_new = v_def then raise exception 'Expected the known client rule before applying this change'; end if;
  execute v_new;
end $patch$;

-- D. A task stays with its company when staff save it, and staff may start a
-- task only for a company they can already open. Renaming a company they manage
-- still carries its tasks along.
create or replace function private.aitask_guard_staff_task_company() returns trigger
language plpgsql security definer set search_path to '' as $f$
declare
  v_new_id text := nullif(btrim(coalesce(new.data ->> 'clientId', '')), '');
  v_new_key text := lower(btrim(coalesce(new.data ->> 'clientName', '')));
  v_old_id text;
  v_old_key text;
  v_company_key text;
begin
  if (select auth.uid()) is null
    or private.aitask_is_super_admin(new.workspace_id)
    or private.aitask_member_role(new.workspace_id) is distinct from 'Staff'
    or current_setting('aitask.client_name_sync', true) = 'true' then return new; end if;

  if tg_op = 'INSERT' then
    -- Both the company ID and the company name give access, so check both.
    for v_company_key, v_old_id in
      select client.client_key, client.entity_id from public.aitask_entities client
      where client.workspace_id = new.workspace_id and client.entity_type = 'client'
        and (client.entity_id = v_new_id or client.client_key = v_new_key)
    loop
      if not private.aitask_can_view_client(new.workspace_id, v_company_key)
        and not private.aitask_can_access_service_client(new.workspace_id, v_old_id) then
        raise check_violation using message = 'This company is outside your portfolio.';
      end if;
    end loop;
    return new;
  end if;

  v_old_id := nullif(btrim(coalesce(old.data ->> 'clientId', '')), '');
  v_old_key := lower(btrim(coalesce(old.data ->> 'clientName', '')));
  if v_new_id is not distinct from v_old_id and v_new_key = v_old_key then return new; end if;
  if v_new_id is not distinct from v_old_id then
    -- The same command renames this company (its own rules decide who may).
    if private.aitask_renamed_client_key(v_new_key) = v_old_key then return new; end if;
    -- The company already has the new name and the task is catching up.
    if exists (
      select 1 from public.aitask_entities client
      where client.workspace_id = new.workspace_id and client.entity_type = 'client'
        and client.entity_id = v_new_id and client.client_key = v_new_key
    ) then return new; end if;
  end if;
  raise check_violation using message = 'You do not have permission to change the client.';
end; $f$;
revoke all on function private.aitask_guard_staff_task_company() from public, anon, authenticated;
create trigger aitask_00_guard_staff_task_company before insert or update of data on public.aitask_entities
  for each row when (new.entity_type = 'task') execute function private.aitask_guard_staff_task_company();

-- E. Members cannot change their own profile email directly (the confirmed email-change flow still can).
create or replace function private.aitask_guard_member_email() returns trigger
language plpgsql security definer set search_path to '' as $f$
begin
  if (select auth.uid()) is null or private.aitask_is_super_admin(new.workspace_id)
    or lower(btrim(coalesce(new.email, ''))) = lower(btrim(coalesce(old.email, ''))) then return new; end if;
  if not exists (select 1 from auth.users u where u.id = new.auth_user_id and lower(u.email) = lower(btrim(coalesce(new.email, '')))) then
    raise check_violation using message = 'Change your sign-in email first. Your profile email follows it.';
  end if;
  return new;
end; $f$;
revoke all on function private.aitask_guard_member_email() from public, anon, authenticated;
create trigger aitask_guard_member_email before update of email on public.aitask_members
  for each row execute function private.aitask_guard_member_email();

-- F. Not needed right.
revoke truncate on public.aitask_tutorial_feedback from authenticated;
