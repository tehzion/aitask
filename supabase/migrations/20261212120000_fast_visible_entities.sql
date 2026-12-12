-- Faster row visibility (client feedback, 12 Dec 2026: every action waits).
--
-- private.aitask_rls_visible_entities() lists the tasks, projects and
-- companies the signed-in member may read; the read policy on
-- aitask_entities calls it once per query. It used to call
-- aitask_can_view_task / _project / _client for every row, and each of those
-- looked the member up again (role, id, HOD, super admin, permissions) several
-- times per row, and re-checked tasks and projects inside every company: about
-- 0.6 s per read on the live database.
--
-- This version looks the member up once per workspace and decides tasks, then
-- projects, then companies as three set-based queries. Each expression mirrors
-- the existing helper functions line for line, so the visible set is
-- unchanged; those helpers stay as they are for the write checks.
--   aitask_can_view_task            20261202060131_task_second_assignee
--   aitask_can_view_project         (live definition, staffMemberIds rule)
--   aitask_can_view_client          (live definition)
--   aitask_rls_visible_entities     20261110114105_rls_read_speedup

create or replace function private.aitask_rls_visible_entities()
returns table(kind text, workspace_id text, entity_id text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws text;
  v_member text;
  v_role text;
  v_hod boolean;
  v_super boolean;
  v_client_key text;
  v_view_all_tasks boolean;
  v_view_all_clients boolean;
  v_create_tasks boolean;
  v_dept_scoped boolean;
  v_departments text[];
begin
  for v_ws in
    select distinct member.workspace_id from public.aitask_members member
    where member.auth_user_id = (select auth.uid())
  loop
    -- The member, once (the helpers each looked these up per row).
    v_member := private.aitask_member_id(v_ws);
    v_role := private.aitask_member_role(v_ws);
    v_hod := private.aitask_is_hod(v_ws);
    v_super := private.aitask_is_super_admin(v_ws);
    v_client_key := private.aitask_member_client_key(v_ws);
    v_view_all_tasks := private.aitask_has_permission(v_ws, 'viewAllTasks');
    v_view_all_clients := private.aitask_has_permission(v_ws, 'viewAllClients');
    v_create_tasks := private.aitask_has_permission(v_ws, 'createTasks');
    v_dept_scoped := private.aitask_role_is_department_scoped(v_ws);
    v_departments := (
      select member.departments from public.aitask_members member
      where member.workspace_id = v_ws and member.auth_user_id = (select auth.uid())
    );

    return query
    with
    -- aitask_can_view_task, per task.
    tasks as materialized (
      select task.entity_id, task.client_id, task.client_key, task.created_by, task.parent_id, task.data,
        coalesce(case
          when v_super then true
          -- aitask_is_secondary_task_assignee
          when (case when nullif(task.data ->> 'secondaryAssigneeId', '') is not null then coalesce(
              task.data ->> 'secondaryAssigneeId' = v_member
              and task.data ->> 'assignedTo' is distinct from task.data ->> 'secondaryAssigneeId'
              and v_role = 'Staff'
              and not v_hod,
              false) else false end) then true
          when v_hod and task.data ->> 'responsibleHodId' = v_member then true
          when v_role in ('Project Manager', 'Staff') and task.assigned_to = v_member then true
          when v_role = 'Project Manager' then
            case
              when nullif(btrim(coalesce(task.data ->> 'projectId', task.parent_id, '')), '') is not null
                -- aitask_can_view_project for a PM who is not a super admin
                then private.aitask_project_manager_id_is_assigned(v_ws, coalesce(task.data ->> 'projectId', task.parent_id), v_member)
              else task.assigned_to = v_member
                or (nullif(btrim(task.assigned_to), '') is null and task.data ->> 'assignedBy' = v_member)
                or task.created_by = v_member
                or exists (
                  select 1 from public.aitask_entities client
                  where client.workspace_id = v_ws
                    and client.entity_type = 'client'
                    and ((task.client_id is not null and client.entity_id = task.client_id) or (task.client_id is null and client.client_key = task.client_key))
                    and client.created_by = v_member
                )
            end
          when v_role = 'Staff' then
            (
              (
                (not v_hod and v_view_all_tasks)
                or task.assigned_to = v_member
                or task.created_by = v_member
                or (
                  v_dept_scoped
                  and private.aitask_task_department(task.data ->> 'department') = any(coalesce(v_departments, array[]::text[]))
                )
              )
              and (
                not v_hod
                or nullif(btrim(coalesce(task.data ->> 'projectId', task.parent_id, '')), '') is null
                or private.aitask_hod_id_is_assigned(v_ws, coalesce(task.data ->> 'projectId', task.parent_id), v_member)
              )
            )
          when v_role = 'Client' then task.client_key = v_client_key
          else false
        end, false) as visible
      from public.aitask_entities task
      where task.workspace_id = v_ws and task.entity_type = 'task'
    ),
    visible_tasks as materialized (
      select * from tasks where visible
    ),
    -- aitask_can_view_project, per project.
    projects as materialized (
      select project.entity_id, project.client_id, project.client_key,
        coalesce(case v_role
          when 'Project Manager' then v_super
            or private.aitask_project_manager_id_is_assigned(v_ws, project.entity_id, v_member)
          when 'Client' then project.client_key = v_client_key
          when 'Staff' then
            (not v_hod and coalesce(project.data -> 'staffMemberIds', '[]'::jsonb) ? v_member)
            or (v_hod and private.aitask_hod_id_is_assigned(v_ws, project.entity_id, v_member))
            or (project.created_by = v_member
              and (not v_hod or not (project.data ? 'hodMemberIds')
                or private.aitask_hod_id_is_assigned(v_ws, project.entity_id, v_member)))
            or exists (
              select 1 from visible_tasks task
              where coalesce(nullif(btrim(task.data ->> 'projectId'), ''), task.parent_id) = project.entity_id
            )
            or (not (project.data ? 'staffMemberIds') and not v_hod and v_create_tasks
              and (project.created_by is null or exists (
                select 1 from public.aitask_members creator
                where creator.workspace_id = v_ws and creator.id = project.created_by and creator.is_super_admin)))
          else false
        end, false) as visible
      from public.aitask_entities project
      where project.workspace_id = v_ws and project.entity_type = 'project'
    ),
    visible_projects as materialized (
      select * from projects where visible
    ),
    -- aitask_can_view_client by company key, then the extra PM and HOD rules
    -- of the visibility list.
    clients as materialized (
      select client.entity_id, client.client_key, client.created_by
      from public.aitask_entities client
      where client.workspace_id = v_ws and client.entity_type = 'client'
        and (case v_role
          when 'Project Manager' then
            v_super
            or exists (
              select 1 from public.aitask_entities owned
              where owned.workspace_id = v_ws and owned.entity_type = 'client'
                and owned.client_key = client.client_key and owned.created_by = v_member
            )
            or exists (
              select 1 from visible_tasks task
              where task.client_key = client.client_key
                and (nullif(task.data ->> 'projectId', '') is null
                  or private.aitask_project_manager_id_is_assigned(v_ws, task.data ->> 'projectId', v_member))
            )
            or exists (
              select 1 from visible_projects project where project.client_key = client.client_key
            )
          when 'Client' then client.client_key = v_client_key
          when 'Staff' then v_view_all_clients
            or exists (
              select 1 from public.aitask_entities owned
              where owned.workspace_id = v_ws and owned.entity_type = 'client'
                and owned.client_key = client.client_key and owned.created_by = v_member
            )
            or exists (
              select 1 from visible_tasks task where task.client_key = client.client_key
            )
            or (
              v_hod
              and exists (select 1 from visible_projects project where project.client_key = client.client_key)
            )
          else false
        end)
        and (
          v_role <> 'Project Manager'
          or v_super
          or client.created_by = v_member
          or exists (
            select 1 from visible_projects project
            where project.client_id = client.entity_id or (project.client_id is null and project.client_key = client.client_key)
          )
          or exists (
            select 1 from tasks task
            where (task.client_id = client.entity_id or (task.client_id is null and task.client_key = client.client_key))
              and nullif(btrim(coalesce(task.data ->> 'projectId', task.parent_id, '')), '') is null
              and task.created_by = v_member
          )
        )
        and (
          not v_hod
          or v_super
          or client.created_by = v_member
          or exists (
            select 1 from visible_projects project
            where project.client_id = client.entity_id or (project.client_id is null and project.client_key = client.client_key)
          )
          or exists (
            select 1 from visible_tasks task
            where task.client_id = client.entity_id or (task.client_id is null and task.client_key = client.client_key)
          )
        )
    )
    select 'task'::text, v_ws, task.entity_id from visible_tasks task
    union all
    select 'project'::text, v_ws, project.entity_id from visible_projects project
    union all
    select 'client'::text, v_ws, client.entity_id from clients client;
  end loop;
end;
$$;

revoke all on function private.aitask_rls_visible_entities() from public, anon;
grant execute on function private.aitask_rls_visible_entities() to authenticated;
