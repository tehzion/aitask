-- An HOD named on a task reviews it, even when the project's HOD list does not
-- include them. The app already offered the approval and this check refused it.
-- The task must still be in one of their departments, and nobody approves work
-- they did themselves. The responsibleHodId line is the only change.
create or replace function private.aitask_review_member_can_lead(p_workspace text, p_task jsonb, p_member text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.aitask_members member
    join auth.users auth_user on auth_user.id = member.auth_user_id
    where member.workspace_id = p_workspace
      and member.id = p_member
      and (auth_user.banned_until is null or auth_user.banned_until <= now())
      and (
        ((member.role = 'HOD' or (member.role = 'Staff' and member.custom_role_id = 'builtin-hod'))
          and private.aitask_task_department(p_task ->> 'department') = any(coalesce(member.departments, array[]::text[]))
          and (nullif(btrim(p_task ->> 'projectId'), '') is null
            or p_task ->> 'responsibleHodId' = member.id
            or private.aitask_hod_id_is_assigned(p_workspace, p_task ->> 'projectId', member.id)))
        or (
          member.role = 'Project Manager'
          and (
            member.is_super_admin
            or (
              nullif(btrim(p_task ->> 'projectId'), '') is not null
              and private.aitask_project_manager_id_is_assigned(p_workspace, p_task ->> 'projectId', member.id)
            )
            or (
              nullif(btrim(p_task ->> 'projectId'), '') is null
              and (
                member.id in (p_task ->> 'createdBy', p_task ->> 'assignedTo')
                or (nullif(btrim(p_task ->> 'assignedTo'), '') is null and member.id = p_task ->> 'assignedBy')
                or exists (
                  select 1 from public.aitask_entities client
                  where client.workspace_id = p_workspace
                    and client.entity_type = 'client'
                    and client.created_by = member.id
                    and client.client_key = lower(btrim(p_task ->> 'clientName'))
                )
              )
            )
          )
        )
      )
  );
$function$;
