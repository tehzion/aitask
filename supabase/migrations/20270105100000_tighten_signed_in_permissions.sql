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

CREATE OR REPLACE FUNCTION public.aitask_execute_command_legacy(p_workspace_id text, p_command_id uuid, p_command_type text, p_operations jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor_id text;
  v_existing_response jsonb;
  v_operation jsonb;
  v_kind text;
  v_action text;
  v_entity_type text;
  v_entity_id text;
  v_parent_id text;
  v_old_parent_id text;
  v_expected_version bigint;
  v_actual_version bigint;
  v_old_data jsonb;
  v_new_data jsonb;
  v_member_data jsonb;
  v_changed_fields text[];
  v_changed jsonb := '[]'::jsonb;
  v_deleted jsonb := '[]'::jsonb;
  v_row_version bigint;
  v_row_updated_at timestamptz;
  v_workspace_version bigint;
  v_response jsonb;
begin
  if (select auth.uid()) is null then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Authentication required.');
  end if;

  v_actor_id := private.aitask_member_id(p_workspace_id);
  if v_actor_id is null then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Workspace membership required.');
  end if;

  if p_command_type not in (
    'workspace.patch', 'task.create', 'task.update', 'task.delete',
    'project.create', 'project.update', 'project.delete',
    'client.upsert', 'client.rename', 'client.delete',
    'comment.add', 'approval.review', 'approval.revision',
    'notification.read', 'notification.read_all', 'member.update',
    'member.manage', 'role.manage', 'registration.review', 'task_status.manage',
    'reminder.generate'
  ) then
    return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', 'Unsupported command type.');
  end if;

  if jsonb_typeof(p_operations) <> 'array' or jsonb_array_length(p_operations) = 0 or jsonb_array_length(p_operations) > 500 then
    return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', 'Commands require between 1 and 500 operations.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_command_id::text, 0));

  select response into v_existing_response
  from public.aitask_command_receipts
  where workspace_id = p_workspace_id
    and actor_member_id = v_actor_id
    and command_id = p_command_id;

  if v_existing_response is not null then
    return v_existing_response || jsonb_build_object('replayed', true);
  end if;

  -- Preflight every operation before the first write so conflicts never partially apply.
  for v_operation in select value from jsonb_array_elements(p_operations)
  loop
    v_kind := v_operation ->> 'kind';
    v_action := v_operation ->> 'action';
    v_entity_type := v_operation ->> 'entityType';
    v_entity_id := v_operation ->> 'entityId';
    v_parent_id := nullif(v_operation ->> 'parentId', '');
    v_expected_version := coalesce((v_operation ->> 'expectedVersion')::bigint, 0);
    v_new_data := coalesce(v_operation -> 'data', '{}'::jsonb);

    if v_kind not in ('entity', 'member') or v_action not in ('insert', 'update', 'delete') or coalesce(v_entity_id, '') = '' then
      return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', 'Malformed command operation.');
    end if;

    if v_kind = 'entity' then
      if v_entity_type not in ('client', 'project', 'task', 'comment', 'approval', 'notification', 'registration', 'custom_role', 'task_status') then
        return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', 'Unsupported entity type.');
      end if;

      select version, data, parent_id
        into v_actual_version, v_old_data, v_old_parent_id
      from public.aitask_entities
      where workspace_id = p_workspace_id and entity_type = v_entity_type and entity_id = v_entity_id;

      if v_action = 'insert' and v_actual_version is not null then
        if v_old_data = v_new_data then
          -- Identical re-send of an insert already applied: skip it.
          continue;
        end if;
        return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'error', 'The record already exists.',
          'conflict', jsonb_build_object('entityType', v_entity_type, 'entityId', v_entity_id, 'expectedVersion', 0, 'actualVersion', v_actual_version, 'current', private.aitask_conflict_current(p_workspace_id, v_entity_type, v_entity_id, v_old_parent_id, v_old_data)));
      elsif v_action in ('update', 'delete') and v_actual_version is null then
        return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'error', 'The record no longer exists.');
      elsif v_action in ('update', 'delete') and v_actual_version <> v_expected_version then
        return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'error', 'A newer version of this record is available.',
          'conflict', jsonb_build_object('entityType', v_entity_type, 'entityId', v_entity_id, 'expectedVersion', v_expected_version, 'actualVersion', v_actual_version, 'current', private.aitask_conflict_current(p_workspace_id, v_entity_type, v_entity_id, v_old_parent_id, v_old_data), 'attempted', v_new_data));
      end if;

      if not private.aitask_can_mutate_entity(
        p_workspace_id,
        v_action,
        v_entity_type,
        v_entity_id,
        coalesce(v_parent_id, v_old_parent_id),
        v_old_data,
        v_new_data
      ) then
        return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'You do not have permission to make this change.');
      end if;
    else
      select version, to_jsonb(member)
        into v_actual_version, v_old_data
      from public.aitask_members member
      where workspace_id = p_workspace_id and id = v_entity_id;

      if v_action = 'insert' and v_actual_version is not null then
        return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'error', 'The member already exists.');
      elsif v_action in ('update', 'delete') and v_actual_version is null then
        return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'error', 'The member no longer exists.');
      elsif v_action in ('update', 'delete') and v_actual_version <> v_expected_version then
        return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'error', 'A newer member record is available.',
          'conflict', jsonb_build_object('entityType', 'member', 'entityId', v_entity_id, 'expectedVersion', v_expected_version, 'actualVersion', v_actual_version));
      end if;

      if not private.aitask_is_admin(p_workspace_id)
        and not (v_action = 'update' and v_old_data ->> 'auth_user_id' = (select auth.uid())::text) then
        return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'You do not have permission to manage this member.');
      end if;
    end if;

    v_actual_version := null;
    v_old_data := null;
    v_old_parent_id := null;
  end loop;

  for v_operation in select value from jsonb_array_elements(p_operations)
  loop
    v_kind := v_operation ->> 'kind';
    v_action := v_operation ->> 'action';
    v_entity_type := v_operation ->> 'entityType';
    v_entity_id := v_operation ->> 'entityId';
    v_parent_id := nullif(v_operation ->> 'parentId', '');
    v_new_data := coalesce(v_operation -> 'data', '{}'::jsonb);

    if v_kind = 'entity' then
      select data into v_old_data
      from public.aitask_entities
      where workspace_id = p_workspace_id and entity_type = v_entity_type and entity_id = v_entity_id;

      if v_action = 'insert' then
        if v_old_data is not null and v_old_data = v_new_data then
          -- Already applied; keep the stored row and report its current version.
          select version, updated_at into v_row_version, v_row_updated_at
          from public.aitask_entities
          where workspace_id = p_workspace_id and entity_type = v_entity_type and entity_id = v_entity_id;
        else
          insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
          values (p_workspace_id, v_entity_type, v_entity_id, v_parent_id, v_new_data)
          returning version, updated_at into v_row_version, v_row_updated_at;
        end if;
      elsif v_action = 'update' then
        update public.aitask_entities
        set parent_id = v_parent_id, data = v_new_data
        where workspace_id = p_workspace_id and entity_type = v_entity_type and entity_id = v_entity_id
        returning version, updated_at into v_row_version, v_row_updated_at;
      else
        delete from public.aitask_entities
        where workspace_id = p_workspace_id and entity_type = v_entity_type and entity_id = v_entity_id;
        v_deleted := v_deleted || jsonb_build_array(jsonb_build_object('entityType', v_entity_type, 'entityId', v_entity_id));
      end if;

      v_changed_fields := private.aitask_json_changed_fields(v_old_data, case when v_action = 'delete' then '{}'::jsonb else v_new_data end);
      if v_entity_type in ('task', 'project', 'client', 'approval', 'custom_role', 'task_status') or v_action = 'delete' then
        insert into public.aitask_audit_events(
          workspace_id, actor_member_id, command_id, action, entity_type, entity_id, changed_fields, metadata
        ) values (
          p_workspace_id, v_actor_id, p_command_id, v_action, v_entity_type, v_entity_id, v_changed_fields,
          jsonb_build_object('parentId', v_parent_id)
        );
      end if;

      if v_action <> 'delete' then
        v_changed := v_changed || jsonb_build_array(jsonb_build_object(
          'entityType', v_entity_type,
          'entityId', v_entity_id,
          'version', v_row_version,
          'updatedAt', v_row_updated_at
        ));
      end if;
    else
      v_member_data := v_new_data;
      select to_jsonb(member) into v_old_data
      from public.aitask_members member
      where workspace_id = p_workspace_id and id = v_entity_id;

      if v_action = 'insert' then
        insert into public.aitask_members(
          id, workspace_id, auth_user_id, name, email, role, department, avatar, client_name,
          is_super_admin, must_reset_password, custom_role_id, custom_role_name, permissions
        ) values (
          v_entity_id, p_workspace_id, nullif(v_member_data ->> 'auth_user_id', '')::uuid,
          v_member_data ->> 'name', nullif(v_member_data ->> 'email', ''), v_member_data ->> 'role',
          v_member_data ->> 'department', nullif(v_member_data ->> 'avatar', ''), nullif(v_member_data ->> 'client_name', ''),
          coalesce((v_member_data ->> 'is_super_admin')::boolean, false),
          coalesce((v_member_data ->> 'must_reset_password')::boolean, false),
          nullif(v_member_data ->> 'custom_role_id', ''), nullif(v_member_data ->> 'custom_role_name', ''),
          coalesce(v_member_data -> 'permissions', '{}'::jsonb)
        ) returning version, updated_at into v_row_version, v_row_updated_at;
      elsif v_action = 'update' then
        update public.aitask_members set
          auth_user_id = nullif(v_member_data ->> 'auth_user_id', '')::uuid,
          name = v_member_data ->> 'name',
          email = nullif(v_member_data ->> 'email', ''),
          role = v_member_data ->> 'role',
          department = v_member_data ->> 'department',
          avatar = nullif(v_member_data ->> 'avatar', ''),
          client_name = nullif(v_member_data ->> 'client_name', ''),
          is_super_admin = coalesce((v_member_data ->> 'is_super_admin')::boolean, false),
          must_reset_password = coalesce((v_member_data ->> 'must_reset_password')::boolean, false),
          custom_role_id = nullif(v_member_data ->> 'custom_role_id', ''),
          custom_role_name = nullif(v_member_data ->> 'custom_role_name', ''),
          permissions = coalesce(v_member_data -> 'permissions', '{}'::jsonb)
        where workspace_id = p_workspace_id and id = v_entity_id
        returning version, updated_at into v_row_version, v_row_updated_at;
      else
        delete from public.aitask_members where workspace_id = p_workspace_id and id = v_entity_id;
        v_deleted := v_deleted || jsonb_build_array(jsonb_build_object('entityType', 'member', 'entityId', v_entity_id));
      end if;

      v_changed_fields := private.aitask_json_changed_fields(v_old_data, case when v_action = 'delete' then '{}'::jsonb else v_member_data end);
      insert into public.aitask_audit_events(
        workspace_id, actor_member_id, command_id, action, entity_type, entity_id, changed_fields
      ) values (p_workspace_id, v_actor_id, p_command_id, v_action, 'member', v_entity_id, v_changed_fields);

      if v_action <> 'delete' then
        v_changed := v_changed || jsonb_build_array(jsonb_build_object(
          'entityType', 'member', 'entityId', v_entity_id, 'version', v_row_version, 'updatedAt', v_row_updated_at
        ));
      end if;
    end if;
  end loop;

  update public.aitask_workspaces
  set version = version + 1, updated_at = now()
  where id = p_workspace_id
  returning version into v_workspace_version;

  v_response := jsonb_build_object(
    'ok', true,
    'commandId', p_command_id,
    'workspaceVersion', v_workspace_version,
    'changed', v_changed,
    'deleted', v_deleted,
    'refreshScope', case when jsonb_array_length(p_operations) > 20 then 'workspace' else 'rows' end
  );

  insert into public.aitask_command_receipts(workspace_id, actor_member_id, command_id, command_type, response)
  values (p_workspace_id, v_actor_id, p_command_id, p_command_type, v_response);

  return v_response;
exception
  when check_violation then
    return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', case
      when sqlerrm like 'new row for relation%' or length(sqlerrm) > 300 then 'The command contains invalid data.'
      else sqlerrm end);
  when not_null_violation or invalid_text_representation then
    return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', 'The command contains invalid data.');
end;
$function$;

CREATE OR REPLACE FUNCTION public.aitask_execute_service_command(p_workspace_id text, p_command_id uuid, p_command_type text, p_operations jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor_id text := private.aitask_member_id(p_workspace_id);
  v_role text := private.aitask_member_role(p_workspace_id);
  v_existing jsonb;
  v_op jsonb;
  v_type text;
  v_id text;
  v_action text;
  v_parent text;
  v_cycle_parent text;
  v_expected bigint;
  v_actual bigint;
  v_old jsonb;
  v_new jsonb;
  v_client_id text;
  v_version bigint;
  v_updated timestamptz;
  v_changed jsonb := '[]'::jsonb;
  v_deleted jsonb := '[]'::jsonb;
  v_workspace_version bigint;
  v_response jsonb;
begin
  if (select auth.uid()) is null or v_actor_id is null or v_role = 'Client' then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Service workspace membership required.');
  end if;
  if p_command_type not in ('service_package.manage', 'service_workflow.manage', 'client_plan.manage', 'service_cycle.manage', 'deliverable.manage', 'deliverable.workflow.generate', 'cycle_comment.manage', 'addon.manage')
    or jsonb_typeof(p_operations) <> 'array' or jsonb_array_length(p_operations) < 1 or jsonb_array_length(p_operations) > 500 then
    return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', 'Invalid service command.');
  end if;
  if (p_command_type = 'service_package.manage' and not private.aitask_has_permission(p_workspace_id, 'manageServiceCatalog'))
    or (p_command_type = 'service_workflow.manage' and not private.aitask_has_permission(p_workspace_id, 'manageTaskTemplates'))
    or (p_command_type in ('client_plan.manage','addon.manage') and not private.aitask_has_permission(p_workspace_id, 'manageClientPlans'))
    or (p_command_type = 'deliverable.workflow.generate' and not private.aitask_has_permission(p_workspace_id, 'manageServiceCycles')) then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'The required service capability is missing.');
  end if;
  perform set_config('aitask.command_type', p_command_type, true);
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_command_id::text, 0));
  select response into v_existing from public.aitask_command_receipts
    where workspace_id = p_workspace_id and actor_member_id = v_actor_id and command_id = p_command_id;
  if v_existing is not null then return v_existing || jsonb_build_object('replayed', true); end if;

  for v_op in select value from jsonb_array_elements(p_operations) loop
    v_type := v_op ->> 'entityType'; v_id := v_op ->> 'entityId'; v_action := v_op ->> 'action';
    v_parent := nullif(v_op ->> 'parentId', ''); v_new := coalesce(v_op -> 'data', '{}'::jsonb);
    v_expected := coalesce((v_op ->> 'expectedVersion')::bigint, 0);
    if v_op ->> 'kind' <> 'entity' or v_action not in ('insert','update','delete')
      or v_type not in ('client','task','service_package','service_workflow_template','service_pricing_snapshot','client_plan','service_cycle','deliverable','cycle_comment','addon') or coalesce(v_id,'') = '' then
      return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', 'Malformed service operation.');
    end if;
    select version, data into v_actual, v_old from public.aitask_entities
      where workspace_id = p_workspace_id and entity_type = v_type and entity_id = v_id;
    if v_action = 'insert' and v_actual is not null then
      return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'error', 'The record already exists.');
    elsif v_action in ('update','delete') and v_actual is null then
      return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'error', 'The record no longer exists.');
    elsif v_action in ('update','delete') and v_actual <> v_expected then
      return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'error', 'A newer record is available.', 'conflict',
        jsonb_build_object('entityType',v_type,'entityId',v_id,'expectedVersion',v_expected,'actualVersion',v_actual,'current',private.aitask_conflict_current(p_workspace_id,v_type,v_id,null,v_old)));
    end if;
    v_client_id := coalesce(v_new ->> 'clientId', v_old ->> 'clientId');
    if not private.aitask_service_target_in_scope(
      p_workspace_id, v_action, v_type, v_old, v_new
    ) then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'This company is outside your portfolio.');
    end if;
    if v_type = 'client' and not private.aitask_is_super_admin(p_workspace_id) then
      if v_action = 'insert' and not private.aitask_can_create_client(p_workspace_id) then
        return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Client creation is not permitted.');
      elsif v_action = 'update'
        and not private.aitask_can_edit_client(p_workspace_id, lower(btrim(coalesce(v_old ->> 'clientName','')))) then
        return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'This company is outside your portfolio.');
      elsif v_action = 'delete' and (
        not private.aitask_can_delete_client(p_workspace_id)
        or not private.aitask_can_edit_client(p_workspace_id, lower(btrim(coalesce(v_old ->> 'clientName',''))))
      ) then
        return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'This company is outside your portfolio.');
      end if;
    end if;
    if v_type = 'client' and v_action = 'update' and not private.aitask_is_super_admin(p_workspace_id)
      and coalesce(v_new ->> 'createdBy', v_old ->> 'createdBy','') is distinct from coalesce(v_old ->> 'createdBy','')
      and not private.aitask_can_hand_over_client(p_workspace_id, v_old ->> 'createdBy', v_new ->> 'createdBy') then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Company ownership cannot be changed.');
    end if;
    if v_type = 'client' and not private.aitask_has_permission(p_workspace_id, 'manageClientPlans') then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Client plan management is required.');
    elsif v_type = 'service_package' and not private.aitask_has_permission(p_workspace_id, 'manageServiceCatalog') then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Service catalog management is required.');
    elsif v_type = 'service_workflow_template' and not private.aitask_has_permission(p_workspace_id, 'manageTaskTemplates') then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Task template management is required.');
    elsif v_type = 'service_pricing_snapshot' and not private.aitask_has_permission(p_workspace_id, 'viewServicePrices') then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Service price access is required.');
    elsif v_type in ('client_plan','addon') and not private.aitask_has_permission(p_workspace_id, 'manageClientPlans') then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Client plan management is required.');
    elsif v_type in ('service_cycle','deliverable','cycle_comment')
      and not private.aitask_can_access_service_client(p_workspace_id, v_client_id) then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'This client is outside your assigned scope.');
    elsif v_type = 'cycle_comment' and v_action = 'insert' and v_new ->> 'userId' <> v_actor_id then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Comments must belong to the signed-in member.');
    elsif v_type = 'task' and p_command_type = 'deliverable.workflow.generate' and not (
      v_action = 'insert'
      and coalesce((v_new ->> 'generatedFromDeliverable')::boolean,false)
      and coalesce(v_new ->> 'createdBy','') = v_actor_id
      and coalesce(v_new ->> 'assignedTo','') = ''
      and coalesce(v_new ->> 'deliverableId','') <> ''
      and coalesce(v_new ->> 'serviceCycleId','') <> ''
      and coalesce(v_new ->> 'visibility','internal') in ('internal','client-visible')
      and private.aitask_can_access_service_client(p_workspace_id, v_client_id)
      and private.aitask_generated_task_references_are_valid(p_workspace_id, v_new)
    ) then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Invalid generated workflow task.');
    elsif v_type = 'task' and p_command_type <> 'deliverable.workflow.generate' and not private.aitask_can_mutate_entity(p_workspace_id,v_action,v_type,v_id,v_parent,v_old,v_new) then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'You cannot update this task.');
    end if;
    if v_type in ('client_plan','service_cycle') and (
      coalesce((v_new ->> 'discountValue')::integer,0) <> 0
      or coalesce((v_new ->> 'taxRateBps')::integer,0) <> 0
      or exists (select 1 from jsonb_array_elements(coalesce(v_new -> 'serviceItems','[]'::jsonb)) item where coalesce((item ->> 'unitPriceMinor')::integer,0) <> 0)
    ) then
      return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', 'Operational service rows cannot contain pricing.');
    elsif v_type = 'addon' and coalesce((v_new ->> 'unitPriceMinor')::integer,0) <> 0 then
      return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', 'Operational add-on rows cannot contain pricing.');
    end if;
    if v_role = 'Staff' and not private.aitask_has_permission(p_workspace_id, 'manageServiceCycles') and v_action = 'update' then
      if v_type = 'service_cycle' and coalesce(v_old ->> 'publishedAt', '') <> ''
        and v_old ? 'addonSnapshots' and not (v_new ? 'addonSnapshots') then
        v_new := jsonb_set(v_new, '{addonSnapshots}', v_old -> 'addonSnapshots');
      end if;
      if v_type = 'service_cycle' and (v_old - array['status','publishedAt','updatedAt']::text[]) <> (v_new - array['status','publishedAt','updatedAt']::text[]) then
        return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Only cycle publication fields may be changed.');
      elsif v_type = 'deliverable' and (v_old - array['status','taskIds','workflowGeneratedAt','workflowGenerationId','deliveredAt','updatedAt']::text[]) <> (v_new - array['status','taskIds','workflowGeneratedAt','workflowGenerationId','deliveredAt','updatedAt']::text[]) then
        return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Only deliverable execution fields may be changed.');
      end if;
    end if;
    v_actual := null; v_old := null;
  end loop;

  for v_op in select value from jsonb_array_elements(p_operations) loop
    v_type := v_op ->> 'entityType'; v_id := v_op ->> 'entityId'; v_action := v_op ->> 'action';
    v_parent := nullif(v_op ->> 'parentId', ''); v_new := coalesce(v_op -> 'data', '{}'::jsonb);
    if p_command_type = 'deliverable.manage' and v_type = 'service_cycle' and v_action = 'update' then
      select data, parent_id, version, updated_at into v_old, v_cycle_parent, v_version, v_updated
      from public.aitask_entities
      where workspace_id=p_workspace_id and entity_type=v_type and entity_id=v_id;
      if coalesce(v_old ->> 'publishedAt', '') <> '' and v_old ? 'addonSnapshots' and not (v_new ? 'addonSnapshots') then
        v_new := jsonb_set(v_new, '{addonSnapshots}', v_old -> 'addonSnapshots');
      end if;
      -- The preceding deliverable write can already have updated the cycle.
      -- Acknowledge that result without attempting a second cycle transition.
      if v_cycle_parent is not distinct from v_parent and (v_old - 'updatedAt') = (v_new - 'updatedAt') then
        v_changed := v_changed || jsonb_build_array(jsonb_build_object('entityType',v_type,'entityId',v_id,'version',v_version,'updatedAt',v_updated));
        continue;
      end if;
    end if;
    if v_action = 'insert' then
      insert into public.aitask_entities(workspace_id,entity_type,entity_id,parent_id,data)
      values(p_workspace_id,v_type,v_id,v_parent,v_new) returning version,updated_at into v_version,v_updated;
    elsif v_action = 'update' then
      update public.aitask_entities set parent_id=v_parent,data=v_new
      where workspace_id=p_workspace_id and entity_type=v_type and entity_id=v_id returning version,updated_at into v_version,v_updated;
    else
      delete from public.aitask_entities where workspace_id=p_workspace_id and entity_type=v_type and entity_id=v_id;
      v_deleted := v_deleted || jsonb_build_array(jsonb_build_object('entityType',v_type,'entityId',v_id));
    end if;
    insert into public.aitask_audit_events(workspace_id,actor_member_id,command_id,action,entity_type,entity_id,changed_fields,metadata)
    values(p_workspace_id,v_actor_id,p_command_id,v_action,v_type,v_id,private.aitask_json_changed_fields('{}'::jsonb,v_new),jsonb_build_object('parentId',v_parent));
    if v_action <> 'delete' then v_changed := v_changed || jsonb_build_array(jsonb_build_object('entityType',v_type,'entityId',v_id,'version',v_version,'updatedAt',v_updated)); end if;
  end loop;
  update public.aitask_workspaces set version=version+1,updated_at=now() where id=p_workspace_id returning version into v_workspace_version;
  v_response := jsonb_build_object('ok',true,'commandId',p_command_id,'workspaceVersion',v_workspace_version,'changed',v_changed,'deleted',v_deleted,'refreshScope',case when jsonb_array_length(p_operations)>20 then 'workspace' else 'rows' end);
  insert into public.aitask_command_receipts(workspace_id,actor_member_id,command_id,command_type,response)
  values(p_workspace_id,v_actor_id,p_command_id,p_command_type,v_response);
  return v_response;
exception when check_violation then
  return jsonb_build_object('ok',false,'code','VALIDATION','error',case
    when sqlerrm like 'new row for relation%' or length(sqlerrm) > 300 then 'The service command contains invalid data.'
    else sqlerrm end);
  when not_null_violation or invalid_text_representation then
  return jsonb_build_object('ok',false,'code','VALIDATION','error','The service command contains invalid data.');
end;
$function$;

CREATE OR REPLACE FUNCTION public.aitask_execute_service_command(p_workspace_id text, p_command_id uuid, p_command_type text, p_operations jsonb, p_expected_workspace_version bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor_id text := private.aitask_member_id(p_workspace_id);
  v_role text := private.aitask_member_role(p_workspace_id);
  v_existing jsonb;
  v_op jsonb;
  v_type text;
  v_id text;
  v_action text;
  v_parent text;
  v_cycle_parent text;
  v_expected bigint;
  v_actual bigint;
  v_old jsonb;
  v_new jsonb;
  v_client_id text;
  v_version bigint;
  v_updated timestamptz;
  v_changed jsonb := '[]'::jsonb;
  v_deleted jsonb := '[]'::jsonb;
  v_workspace_version bigint;
  v_workspace_updated timestamptz;
  v_response jsonb;
begin
  perform set_config('aitask.command_id', p_command_id::text, true);
  if (select auth.uid()) is null or v_actor_id is null or v_role = 'Client' then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Service workspace membership required.');
  end if;
  if p_command_type not in ('service_package.manage', 'service_workflow.manage', 'client_plan.manage', 'service_cycle.manage', 'deliverable.manage', 'deliverable.workflow.generate', 'cycle_comment.manage', 'addon.manage')
    or jsonb_typeof(p_operations) <> 'array' or jsonb_array_length(p_operations) < 1 or jsonb_array_length(p_operations) > 500 then
    return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', 'Invalid service command.');
  end if;

  if p_expected_workspace_version is not null then
    select workspace.version, workspace.updated_at into v_workspace_version, v_workspace_updated
    from public.aitask_workspaces workspace
    where workspace.id = p_workspace_id
    for update;
    if v_workspace_version is distinct from p_expected_workspace_version then
      return jsonb_build_object(
        'ok', false, 'code', 'CONFLICT',
        'error', 'The workspace changed since your last sync. Review the latest data before retrying.',
        'conflict', jsonb_build_object(
          'entityType', 'workspace',
          'entityId', p_workspace_id,
          'expectedVersion', p_expected_workspace_version,
          'actualVersion', v_workspace_version,
          'current', jsonb_build_object('workspaceVersion', v_workspace_version, 'updatedAt', v_workspace_updated)
        )
      );
    end if;
  end if;

  if (p_command_type = 'service_package.manage' and not private.aitask_has_permission(p_workspace_id, 'manageServiceCatalog'))
    or (p_command_type = 'service_workflow.manage' and not private.aitask_has_permission(p_workspace_id, 'manageTaskTemplates'))
    or (p_command_type in ('client_plan.manage','addon.manage') and not private.aitask_has_permission(p_workspace_id, 'manageClientPlans'))
    or (p_command_type = 'deliverable.workflow.generate' and not private.aitask_has_permission(p_workspace_id, 'manageServiceCycles')) then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'The required service capability is missing.');
  end if;
  perform set_config('aitask.command_type', p_command_type, true);
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_command_id::text, 0));
  select response into v_existing from public.aitask_command_receipts
    where workspace_id = p_workspace_id and actor_member_id = v_actor_id and command_id = p_command_id;
  if v_existing is not null then return v_existing || jsonb_build_object('replayed', true); end if;

  for v_op in select value from jsonb_array_elements(p_operations) loop
    v_type := v_op ->> 'entityType'; v_id := v_op ->> 'entityId'; v_action := v_op ->> 'action';
    v_parent := nullif(v_op ->> 'parentId', ''); v_new := coalesce(v_op -> 'data', '{}'::jsonb);
    v_expected := coalesce((v_op ->> 'expectedVersion')::bigint, 0);
    if v_op ->> 'kind' <> 'entity' or v_action not in ('insert','update','delete')
      or v_type not in ('client','task','service_package','service_workflow_template','service_pricing_snapshot','client_plan','service_cycle','deliverable','cycle_comment','addon') or coalesce(v_id,'') = '' then
      return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', 'Malformed service operation.');
    end if;
    select version, data into v_actual, v_old from public.aitask_entities
      where workspace_id = p_workspace_id and entity_type = v_type and entity_id = v_id;
    if v_action = 'insert' and v_actual is not null then
      return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'error', 'The record already exists.');
    elsif v_action in ('update','delete') and v_actual is null then
      return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'error', 'The record no longer exists.');
    elsif v_action in ('update','delete') and v_actual <> v_expected then
      return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'error', 'A newer record is available.', 'conflict',
        jsonb_build_object('entityType',v_type,'entityId',v_id,'expectedVersion',v_expected,'actualVersion',v_actual,'current',private.aitask_conflict_current(p_workspace_id,v_type,v_id,null,v_old)));
    end if;
    v_client_id := coalesce(v_new ->> 'clientId', v_old ->> 'clientId');
    if not private.aitask_service_target_in_scope(
      p_workspace_id, v_action, v_type, v_old, v_new
    ) then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'This company is outside your portfolio.');
    end if;
    if v_type = 'client' and not private.aitask_is_super_admin(p_workspace_id) then
      if v_action = 'insert' and not private.aitask_can_create_client(p_workspace_id) then
        return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Client creation is not permitted.');
      elsif v_action = 'update'
        and not private.aitask_can_edit_client(p_workspace_id, lower(btrim(coalesce(v_old ->> 'clientName','')))) then
        return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'This company is outside your portfolio.');
      elsif v_action = 'delete' and (
        not private.aitask_can_delete_client(p_workspace_id)
        or not private.aitask_can_edit_client(p_workspace_id, lower(btrim(coalesce(v_old ->> 'clientName',''))))
      ) then
        return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'This company is outside your portfolio.');
      end if;
    end if;
    if v_type = 'client' and v_action = 'update' and not private.aitask_is_super_admin(p_workspace_id)
      and coalesce(v_new ->> 'createdBy', v_old ->> 'createdBy','') is distinct from coalesce(v_old ->> 'createdBy','')
      and not private.aitask_can_hand_over_client(p_workspace_id, v_old ->> 'createdBy', v_new ->> 'createdBy') then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Company ownership cannot be changed.');
    end if;
    if v_role = 'Project Manager' and not private.aitask_is_super_admin(p_workspace_id)
      and v_type in ('client_plan','addon','service_pricing_snapshot','service_cycle','deliverable','cycle_comment')
      and v_action in ('update','delete')
      and not private.aitask_can_access_service_client(p_workspace_id, v_old ->> 'clientId') then
      return jsonb_build_object('ok',false,'code','FORBIDDEN','error','This company is outside your portfolio.');
    end if;
    if v_type = 'client' and not private.aitask_has_permission(p_workspace_id, 'manageClientPlans') then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Client plan management is required.');
    elsif v_type = 'service_package' and not private.aitask_has_permission(p_workspace_id, 'manageServiceCatalog') then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Service catalog management is required.');
    elsif v_type = 'service_workflow_template' and not private.aitask_has_permission(p_workspace_id, 'manageTaskTemplates') then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Task template management is required.');
    elsif v_type = 'service_pricing_snapshot' and not private.aitask_has_permission(p_workspace_id, 'viewServicePrices') then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Service price access is required.');
    elsif v_type in ('client_plan','addon') and not private.aitask_has_permission(p_workspace_id, 'manageClientPlans') then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Client plan management is required.');
    elsif v_type in ('service_cycle','deliverable','cycle_comment')
      and not private.aitask_can_access_service_client(p_workspace_id, v_client_id) then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'This client is outside your assigned scope.');
    elsif v_type = 'cycle_comment' and v_action = 'insert' and v_new ->> 'userId' <> v_actor_id then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Comments must belong to the signed-in member.');
    elsif v_type = 'task' and p_command_type = 'deliverable.workflow.generate' and not (
      v_action = 'insert'
      and coalesce((v_new ->> 'generatedFromDeliverable')::boolean,false)
      and coalesce(v_new ->> 'createdBy','') = v_actor_id
      and coalesce(v_new ->> 'assignedTo','') = ''
      and coalesce(v_new ->> 'deliverableId','') <> ''
      and coalesce(v_new ->> 'serviceCycleId','') <> ''
      and coalesce(v_new ->> 'visibility','internal') in ('internal','client-visible')
      and private.aitask_can_access_service_client(p_workspace_id, v_client_id)
      and private.aitask_generated_task_references_are_valid(p_workspace_id, v_new)
    ) then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Invalid generated workflow task.');
    elsif v_type = 'task' and p_command_type <> 'deliverable.workflow.generate' and not private.aitask_can_mutate_entity(p_workspace_id,v_action,v_type,v_id,v_parent,v_old,v_new) then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'You cannot update this task.');
    end if;
    if v_type in ('client_plan','service_cycle') and (
      coalesce((v_new ->> 'discountValue')::integer,0) <> 0
      or coalesce((v_new ->> 'taxRateBps')::integer,0) <> 0
      or exists (select 1 from jsonb_array_elements(coalesce(v_new -> 'serviceItems','[]'::jsonb)) item where coalesce((item ->> 'unitPriceMinor')::integer,0) <> 0)
    ) then
      return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', 'Operational service rows cannot contain pricing.');
    elsif v_type = 'addon' and coalesce((v_new ->> 'unitPriceMinor')::integer,0) <> 0 then
      return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', 'Operational add-on rows cannot contain pricing.');
    end if;
    if v_role = 'Staff' and not private.aitask_has_permission(p_workspace_id, 'manageServiceCycles') and v_action = 'update' then
      if v_type = 'service_cycle' and coalesce(v_old ->> 'publishedAt', '') <> ''
        and v_old ? 'addonSnapshots' and not (v_new ? 'addonSnapshots') then
        v_new := jsonb_set(v_new, '{addonSnapshots}', v_old -> 'addonSnapshots');
      end if;
      if v_type = 'service_cycle' and (v_old - array['status','publishedAt','updatedAt']::text[]) <> (v_new - array['status','publishedAt','updatedAt']::text[]) then
        return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Only cycle publication fields may be changed.');
      elsif v_type = 'deliverable' and (v_old - array['status','taskIds','workflowGeneratedAt','workflowGenerationId','deliveredAt','updatedAt']::text[]) <> (v_new - array['status','taskIds','workflowGeneratedAt','workflowGenerationId','deliveredAt','updatedAt']::text[]) then
        return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Only deliverable execution fields may be changed.');
      end if;
    end if;
    v_actual := null; v_old := null;
  end loop;

  for v_op in select value from jsonb_array_elements(p_operations) loop
    v_type := v_op ->> 'entityType'; v_id := v_op ->> 'entityId'; v_action := v_op ->> 'action';
    v_parent := nullif(v_op ->> 'parentId', ''); v_new := coalesce(v_op -> 'data', '{}'::jsonb);
    if p_command_type = 'deliverable.manage' and v_type = 'service_cycle' and v_action = 'update' then
      select data, parent_id, version, updated_at into v_old, v_cycle_parent, v_version, v_updated
      from public.aitask_entities
      where workspace_id=p_workspace_id and entity_type=v_type and entity_id=v_id;
      if coalesce(v_old ->> 'publishedAt', '') <> '' and v_old ? 'addonSnapshots' and not (v_new ? 'addonSnapshots') then
        v_new := jsonb_set(v_new, '{addonSnapshots}', v_old -> 'addonSnapshots');
      end if;
      -- The preceding deliverable write can already have updated the cycle.
      -- Acknowledge that result without attempting a second cycle transition.
      if v_cycle_parent is not distinct from v_parent and (v_old - 'updatedAt') = (v_new - 'updatedAt') then
        v_changed := v_changed || jsonb_build_array(jsonb_build_object('entityType',v_type,'entityId',v_id,'version',v_version,'updatedAt',v_updated));
        continue;
      end if;
    end if;
    if v_action = 'insert' then
      insert into public.aitask_entities(workspace_id,entity_type,entity_id,parent_id,data)
      values(p_workspace_id,v_type,v_id,v_parent,v_new) returning version,updated_at into v_version,v_updated;
    elsif v_action = 'update' then
      update public.aitask_entities set parent_id=v_parent,data=v_new
      where workspace_id=p_workspace_id and entity_type=v_type and entity_id=v_id returning version,updated_at into v_version,v_updated;
    else
      delete from public.aitask_entities where workspace_id=p_workspace_id and entity_type=v_type and entity_id=v_id;
      v_deleted := v_deleted || jsonb_build_array(jsonb_build_object('entityType',v_type,'entityId',v_id));
    end if;
    insert into public.aitask_audit_events(workspace_id,actor_member_id,command_id,action,entity_type,entity_id,changed_fields,metadata)
    values(p_workspace_id,v_actor_id,p_command_id,v_action,v_type,v_id,private.aitask_json_changed_fields('{}'::jsonb,v_new),jsonb_build_object('parentId',v_parent));
    if v_action <> 'delete' then v_changed := v_changed || jsonb_build_array(jsonb_build_object('entityType',v_type,'entityId',v_id,'version',v_version,'updatedAt',v_updated)); end if;
  end loop;
  update public.aitask_workspaces set version=version+1,updated_at=now() where id=p_workspace_id returning version into v_workspace_version;
  v_response := jsonb_build_object('ok',true,'commandId',p_command_id,'workspaceVersion',v_workspace_version,'changed',v_changed,'deleted',v_deleted,'refreshScope',case when jsonb_array_length(p_operations)>20 then 'workspace' else 'rows' end);
  insert into public.aitask_command_receipts(workspace_id,actor_member_id,command_id,command_type,response)
  values(p_workspace_id,v_actor_id,p_command_id,p_command_type,v_response);
  return v_response;
exception when check_violation then
  return jsonb_build_object('ok',false,'code','VALIDATION','error',case
    when sqlerrm like 'new row for relation%' or length(sqlerrm) > 300 then 'The service command contains invalid data.'
    else sqlerrm end);
  when not_null_violation or invalid_text_representation then
  return jsonb_build_object('ok',false,'code','VALIDATION','error','The service command contains invalid data.');
end;
$function$;

-- B. The author of a comment or decision is the signed-in person, and stays the author.
CREATE OR REPLACE FUNCTION private.aitask_can_mutate_entity_legacy(p_workspace_id text, p_action text, p_entity_type text, p_entity_id text, p_parent_id text, p_old_data jsonb, p_new_data jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_member_id text := private.aitask_member_id(p_workspace_id);
  v_role text := private.aitask_member_role(p_workspace_id);
  v_client_key text := lower(btrim(coalesce(p_new_data ->> 'clientName', p_old_data ->> 'clientName', '')));
  v_old_client_key text := lower(btrim(coalesce(p_old_data ->> 'clientName', p_new_data ->> 'clientName', '')));
  v_creator text := coalesce(p_new_data ->> 'createdBy', p_new_data ->> 'userId', p_old_data ->> 'createdBy', p_old_data ->> 'userId');
  v_notification_visible boolean := false;
  v_old_reads jsonb := coalesce(p_old_data -> 'readByUserIds', '[]'::jsonb);
  v_new_reads jsonb := coalesce(p_new_data -> 'readByUserIds', '[]'::jsonb);
  v_command_type text := current_setting('aitask.command_type', true);
  v_client_command_allowed boolean := current_setting('aitask.client_command_allowed', true) = 'true';
  v_parent_project_id text := nullif(btrim(coalesce(p_parent_id, '')), '');
  v_task_project_id text := nullif(btrim(coalesce(p_new_data ->> 'projectId', p_parent_id, '')), '');
  v_task_client_id text := nullif(btrim(coalesce(p_new_data ->> 'clientId', p_old_data ->> 'clientId', '')), '');
begin
  if v_member_id is null then return false; end if;
  if p_entity_type = 'task' and p_action = 'update'
    and v_role = 'Client'
    and current_setting('aitask.command_type', true) = 'approval.review'
    and current_setting('aitask.client_command_allowed', true) = 'true' then
    return private.aitask_has_permission(p_workspace_id, 'clientReview')
      and lower(btrim(coalesce(p_old_data ->> 'clientName', ''))) = private.aitask_member_client_key(p_workspace_id)
      and coalesce(p_old_data ->> 'visibility', 'client-visible') = 'client-visible';
  end if;


  if p_entity_type = 'task' and p_action = 'update'
    and v_role = 'Project Manager'
    and not private.aitask_is_super_admin(p_workspace_id)
    and nullif(p_old_data ->> 'projectId', '') is not null
    and not private.aitask_project_manager_id_is_assigned(p_workspace_id, p_old_data ->> 'projectId', v_member_id)
    and exists (
      select 1 from unnest(array['projectId','projectName','clientId','clientName','serviceType','department',
        'createdBy','assignedTo','assignedBy','responsibleHodId','assignmentState','assignmentOverride']) field
      where p_old_data -> field is distinct from p_new_data -> field
    ) then return false;
  end if;

  if p_entity_type = 'task' and p_action in ('insert', 'update') then
    if v_parent_project_id is distinct from v_task_project_id

      or (not (p_action = 'update'
          and coalesce(p_old_data ->> 'projectId', '') = coalesce(p_new_data ->> 'projectId', '')
          and coalesce(p_old_data ->> 'clientId', '') = coalesce(p_new_data ->> 'clientId', '')
          and lower(btrim(coalesce(p_old_data ->> 'clientName', ''))) = v_client_key)
        and not private.aitask_task_project_link_is_valid(
          p_workspace_id, v_task_project_id, v_task_client_id, v_client_key
        ))
      or not private.aitask_task_assignment_is_valid(p_workspace_id, p_action, p_old_data, p_new_data) then
      return false;
    end if;
    if p_action = 'insert'
      and v_role = 'Project Manager'
      and v_task_project_id is null
      and not private.aitask_can_view_client(p_workspace_id, v_client_key) then
      return false;
    end if;
  end if;
  if private.aitask_is_super_admin(p_workspace_id) then
    if p_entity_type = 'custom_role' and p_entity_id = 'builtin-hod' and p_action = 'delete' then return false; end if;
    return true;
  end if;

  if p_action = 'insert' then
    return case
      when p_entity_type = 'task' then v_role in ('Project Manager', 'Staff') and v_creator = v_member_id
      when p_entity_type = 'project' then
        private.aitask_has_permission(p_workspace_id, 'createProjects')
        and v_creator = v_member_id
        and private.aitask_project_client_is_valid(p_workspace_id, p_new_data ->> 'clientId', v_client_key)
      when p_entity_type = 'client' then private.aitask_can_create_client(p_workspace_id)
      when p_entity_type in ('comment', 'approval') then
        p_new_data ->> 'userId' = v_member_id
        and coalesce(p_new_data ->> 'createdBy', v_member_id) = v_member_id
        and (
          (v_role <> 'Client' and private.aitask_can_edit_task(p_workspace_id, p_parent_id))
          or (v_role = 'Client' and v_client_command_allowed)
        )
      when p_entity_type = 'notification' then
        v_role in ('Project Manager', 'Staff')
        or (v_role = 'Client' and v_client_command_allowed and v_command_type in ('comment.add', 'approval.review'))
      when p_entity_type in ('registration', 'custom_role', 'task_status') then private.aitask_is_super_admin(p_workspace_id)
      else false
    end;
  end if;

  if p_action = 'delete' then
    return case
      when p_entity_type = 'task' then private.aitask_can_delete_task(p_workspace_id, p_entity_id)
      when p_entity_type = 'project' then private.aitask_can_manage_project(p_workspace_id, p_entity_id)
      when p_entity_type in ('comment', 'approval') then coalesce(p_old_data ->> 'userId', p_old_data ->> 'createdBy') = v_member_id and v_role <> 'Client'
      when p_entity_type = 'client' then
        private.aitask_can_delete_client(p_workspace_id)
        and private.aitask_can_view_client(p_workspace_id, v_client_key)
        and (
          v_role <> 'Project Manager'
          or exists (
            select 1
            from public.aitask_entities client
            where client.workspace_id = p_workspace_id
              and client.entity_type = 'client'
              and client.client_key = v_client_key
              and client.created_by = v_member_id
          )
        )
      when p_entity_type in ('registration', 'custom_role', 'task_status') then private.aitask_is_super_admin(p_workspace_id)
      else false
    end;
  end if;

  if p_entity_type = 'notification' then
    v_notification_visible :=
      coalesce(p_old_data ->> 'targetUserId', '') = v_member_id
      or coalesce(p_old_data ->> 'targetRole', '') = v_role
      or (private.aitask_is_hod(p_workspace_id) and p_old_data ->> 'targetRole' = 'HOD')
      or (v_role = 'Client' and lower(btrim(coalesce(p_old_data ->> 'targetClient', ''))) = private.aitask_member_client_key(p_workspace_id));
    return v_notification_visible
      and (p_old_data - 'readByUserIds' - 'isRead' - 'unreadByUserIds') = (p_new_data - 'readByUserIds' - 'isRead' - 'unreadByUserIds')
      and (
        v_new_reads = v_old_reads
        or (v_old_reads ? v_member_id and v_new_reads = (v_old_reads - v_member_id))
        or (not (v_old_reads ? v_member_id) and v_new_reads = (v_old_reads || jsonb_build_array(v_member_id)))
      );
  end if;

  return case
    when p_entity_type = 'task' then
      private.aitask_can_edit_task(p_workspace_id, p_entity_id)
      or (v_role = 'Client' and v_command_type = 'approval.review' and v_client_command_allowed)
    when p_entity_type = 'client' then
      private.aitask_can_edit_client(p_workspace_id, v_old_client_key)
      and (v_role <> 'Project Manager' or private.aitask_can_edit_client_id(p_workspace_id, p_entity_id))
    when p_entity_type = 'project' then
      private.aitask_can_manage_project(p_workspace_id, p_entity_id)
      and (
        coalesce(p_new_data ->> 'clientId', '') = coalesce(p_old_data ->> 'clientId', '')
        and lower(btrim(coalesce(p_new_data ->> 'clientName', ''))) = lower(btrim(coalesce(p_old_data ->> 'clientName', '')))
        or private.aitask_project_client_is_valid(p_workspace_id, p_new_data ->> 'clientId', v_client_key)
      )
    when p_entity_type in ('comment', 'approval') then v_role <> 'Client'
      and coalesce(p_old_data ->> 'userId', p_old_data ->> 'createdBy') = v_member_id
      and p_new_data -> 'userId' is not distinct from p_old_data -> 'userId'
      and p_new_data -> 'createdBy' is not distinct from p_old_data -> 'createdBy'
    when p_entity_type in ('registration', 'custom_role', 'task_status') then private.aitask_is_super_admin(p_workspace_id)
    else false
  end;
end;
$function$;

-- C. A client may comment only on work that is shown to clients.
CREATE OR REPLACE FUNCTION private.aitask_client_command_allowed(p_workspace_id text, p_command_type text, p_operations jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_member_id text := private.aitask_member_id(p_workspace_id);
  v_client_key text := private.aitask_member_client_key(p_workspace_id);
  v_task_operation jsonb;
  v_child_operation jsonb;
  v_task_id text;
  v_old_task jsonb;
  v_new_task jsonb;
  v_child_data jsonb;
  v_review_status text;
  v_old_revision integer;
  v_old_completion integer;
begin
  if private.aitask_member_role(p_workspace_id) <> 'Client'
    or v_member_id is null
    or v_client_key = '' then
    return false;
  end if;

  if p_command_type = 'comment.add' then
    if jsonb_typeof(p_operations) <> 'array' or jsonb_array_length(p_operations) <> 1 then
      return false;
    end if;
    v_child_operation := p_operations -> 0;
    if v_child_operation ->> 'kind' <> 'entity'
      or v_child_operation ->> 'action' <> 'insert'
      or v_child_operation ->> 'entityType' <> 'comment' then
      return false;
    end if;
    v_child_data := coalesce(v_child_operation -> 'data', '{}'::jsonb);
    v_task_id := coalesce(nullif(v_child_operation ->> 'parentId', ''), v_child_data ->> 'taskId');
    select task.data into v_old_task
    from public.aitask_entities task
    where task.workspace_id = p_workspace_id
      and task.entity_type = 'task'
      and task.entity_id = v_task_id;

    return v_old_task is not null
      and lower(btrim(coalesce(v_old_task ->> 'clientName', ''))) = v_client_key
      and coalesce(v_old_task ->> 'visibility', 'client-visible') = 'client-visible'
      and v_child_data ->> 'id' = v_child_operation ->> 'entityId'
      and v_child_data ->> 'taskId' = v_task_id
      and v_child_data ->> 'userId' = v_member_id
      and length(btrim(coalesce(v_child_data ->> 'text', ''))) between 1 and 2000;
  end if;

  if p_command_type <> 'approval.review'
    or jsonb_typeof(p_operations) <> 'array'
    or jsonb_array_length(p_operations) <> 2 then
    return false;
  end if;

  select value into v_task_operation
  from jsonb_array_elements(p_operations) item(value)
  where value ->> 'kind' = 'entity'
    and value ->> 'action' = 'update'
    and value ->> 'entityType' = 'task'
  limit 1;

  select value into v_child_operation
  from jsonb_array_elements(p_operations) item(value)
  where value ->> 'kind' = 'entity'
    and value ->> 'action' = 'insert'
    and value ->> 'entityType' = 'approval'
  limit 1;

  if v_task_operation is null or v_child_operation is null then return false; end if;
  v_task_id := v_task_operation ->> 'entityId';
  v_new_task := coalesce(v_task_operation -> 'data', '{}'::jsonb);
  v_child_data := coalesce(v_child_operation -> 'data', '{}'::jsonb);

  select task.data into v_old_task
  from public.aitask_entities task
  where task.workspace_id = p_workspace_id
    and task.entity_type = 'task'
    and task.entity_id = v_task_id;

  if v_old_task is null
    or jsonb_typeof(v_new_task) <> 'object'
    or lower(btrim(coalesce(v_old_task ->> 'clientName', ''))) <> v_client_key
    or not (coalesce((v_old_task ->> 'isCompleted')::boolean, false) or v_old_task ->> 'status' = 'Approved')
    or coalesce(v_old_task ->> 'clientApprovalStatus', 'Pending') = 'Approved'
    or v_child_data ->> 'id' <> v_child_operation ->> 'entityId'
    or v_child_data ->> 'taskId' <> v_task_id
    or coalesce(nullif(v_child_operation ->> 'parentId', ''), v_child_data ->> 'taskId') <> v_task_id
    or v_child_data ->> 'userId' <> v_member_id
    or length(coalesce(v_child_data ->> 'note', '')) > 2000
    or coalesce(v_old_task ->> 'revisionCount', '0') !~ '^[0-9]+$'
    or coalesce(v_old_task ->> 'completionPercentage', '0') !~ '^[0-9]+$' then
    return false;
  end if;

  -- Public immutable fields may be omitted by a projected client, but any
  -- supplied value must match the canonical task.
  if exists (
    select 1
    from unnest(array[
      'id', 'clientName', 'projectId', 'projectName', 'serviceType', 'title',
      'description', 'assignedTo', 'startDate', 'dueDate', 'attachmentLink',
      'attachmentName', 'website', 'facebookPage'
    ]::text[]) key
    where v_new_task ? key and v_new_task -> key is distinct from v_old_task -> key
      and not (key = 'assignedTo' and coalesce(v_new_task ->> 'assignedTo', '') = '')
  ) then
    return false;
  end if;

  -- Legacy clients may still send hidden fields during the rollout. They are
  -- accepted only when unchanged; new or modified protected keys are rejected.
  if exists (
    select 1
    from jsonb_object_keys(v_new_task) key
    where key <> all(array[
      'id', 'clientName', 'projectId', 'projectName', 'serviceType', 'title',
      'description', 'assignedTo', 'startDate', 'dueDate', 'attachmentLink',
      'attachmentName', 'website', 'facebookPage', 'clientApprovalStatus',
      'status', 'isCompleted', 'completionPercentage', 'revisionCount', 'completedAt', 'clientRating'
    ]::text[])
      and v_new_task -> key is distinct from v_old_task -> key
  ) then
    return false;
  end if;

  v_review_status := v_child_data ->> 'status';
  if v_new_task ? 'clientRating' and (v_new_task -> 'clientRating') is distinct from (v_old_task -> 'clientRating') then
    if v_review_status <> 'Approved'
      or jsonb_typeof(v_new_task -> 'clientRating') <> 'object'
      or jsonb_typeof(v_new_task -> 'clientRating' -> 'stars') <> 'number'
      or (v_new_task -> 'clientRating' ->> 'stars')::numeric not between 1 and 5
      or (v_new_task -> 'clientRating' ->> 'stars')::numeric <> trunc((v_new_task -> 'clientRating' ->> 'stars')::numeric) then
      return false;
    end if;
  end if;
  v_old_revision := coalesce((v_old_task ->> 'revisionCount')::integer, 0);
  v_old_completion := coalesce((v_old_task ->> 'completionPercentage')::integer, 0);

  if v_new_task ->> 'clientApprovalStatus' <> v_review_status then return false; end if;
  if v_review_status = 'Approved' then
    return ((v_new_task ->> 'status' = 'Approved'
        and not coalesce((v_new_task ->> 'isCompleted')::boolean, true)
        and coalesce((v_new_task ->> 'completionPercentage')::integer, -1) = 80)
        or (v_new_task ->> 'status' = 'Completed'
        and coalesce((v_new_task ->> 'isCompleted')::boolean, false)
        and coalesce((v_new_task ->> 'completionPercentage')::integer, -1) = 100))
      and coalesce((v_new_task ->> 'revisionCount')::integer, v_old_revision) = v_old_revision;
  end if;
  if v_review_status = 'Rejected' then
    return v_new_task ->> 'status' = 'In Progress'
      and not coalesce((v_new_task ->> 'isCompleted')::boolean, true)
      and coalesce((v_new_task ->> 'completionPercentage')::integer, -1) in (50, least(v_old_completion, 90))
      and coalesce((v_new_task ->> 'revisionCount')::integer, v_old_revision + 1) = v_old_revision + 1;
  end if;
  return false;
exception
  when invalid_text_representation then return false;
end;
$function$;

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
