begin;

-- The existing primary assignee remains the task's routing owner. Only a
-- responsible PM may add a second, active Staff member to the task.
create function private.aitask_is_secondary_task_assignee(p_workspace text, p_task jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
  select case when nullif(p_task ->> 'secondaryAssigneeId', '') is not null then coalesce(
    p_task ->> 'secondaryAssigneeId' = private.aitask_member_id(p_workspace)
    and p_task ->> 'assignedTo' is distinct from p_task ->> 'secondaryAssigneeId'
    and private.aitask_member_role(p_workspace) = 'Staff'
    and not private.aitask_is_hod(p_workspace),
    false
  ) else false end;
$$;
revoke all on function private.aitask_is_secondary_task_assignee(text, jsonb) from public, anon, authenticated;

create function private.aitask_guard_second_task_assignee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op = 'UPDATE' then old.data else '{}'::jsonb end;
  v_primary text := nullif(btrim(new.data ->> 'assignedTo'), '');
  v_secondary text;
  v_project text := nullif(btrim(coalesce(v_old ->> 'projectId', new.data ->> 'projectId')), '');
  v_actor text := private.aitask_member_id(new.workspace_id);
begin
  if (select auth.uid()) is null then return new; end if;

  -- Cached clients omit keys they do not know. A current client sends null
  -- explicitly when a PM removes the second assignee.
  if v_old ? 'secondaryAssigneeId' and not (new.data ? 'secondaryAssigneeId') then
    new.data := jsonb_set(new.data, '{secondaryAssigneeId}', v_old -> 'secondaryAssigneeId', true);
  end if;
  v_secondary := nullif(btrim(new.data ->> 'secondaryAssigneeId'), '');

  if private.aitask_is_secondary_task_assignee(new.workspace_id, v_old) and exists (
    select 1 from unnest(array[
      'createdBy', 'assignedTo', 'assignedBy', 'assignedAt', 'responsibleHodId',
      'assignmentState', 'assignmentOverride', 'projectId', 'projectName', 'milestoneId',
      'clientId', 'clientName', 'customerDetails', 'website', 'facebookPage',
      'department', 'serviceType', 'serviceCycleId', 'deliverableId', 'visibility',
      'approvalMode', 'requiresInternalApproval', 'accountableLeadId', 'reviewCover',
      'isRecurring', 'recurrenceFrequency'
    ]) as fields(key)
    where nullif(v_old ->> key, '') is distinct from nullif(new.data ->> key, '')
  ) then
    raise check_violation using message = 'The primary assignee handles assignment and workflow handoff.';
  end if;

  if v_secondary is not null
    and (tg_op = 'INSERT' or v_old ->> 'assignedTo' is distinct from new.data ->> 'assignedTo'
      or v_old -> 'secondaryAssigneeId' is distinct from new.data -> 'secondaryAssigneeId')
    and (v_primary is null or v_primary = v_secondary) then
    raise check_violation using message = 'Choose a primary assignee different from the second assignee.';
  end if;

  if (v_old ->> 'secondaryAssigneeId') is not distinct from (new.data ->> 'secondaryAssigneeId') then
    return new;
  end if;
  if private.aitask_member_role(new.workspace_id) is distinct from 'Project Manager'
    or (v_project is not null and not private.aitask_is_super_admin(new.workspace_id)
      and not private.aitask_project_manager_id_is_assigned(new.workspace_id, v_project, v_actor))
    or coalesce(v_old ->> 'status', new.data ->> 'status') in ('Waiting Approval', 'Approved', 'Completed', 'Cancelled')
    or v_old ->> 'isCompleted' = 'true' then
    raise check_violation using message = 'Only the responsible project manager can change the second assignee before review.';
  end if;
  if v_secondary is not null and (
      jsonb_typeof(new.data -> 'secondaryAssigneeId') <> 'string'
      or not private.aitask_hod_staff_is_eligible(new.workspace_id, v_secondary)
    ) then
    raise check_violation using message = 'Choose active internal Staff with a login.';
  end if;
  if v_secondary is null then
    new.data := jsonb_set(new.data, '{secondaryAssigneeId}', 'null'::jsonb, true);
  else
    new.data := jsonb_set(new.data, '{secondaryAssigneeId}', to_jsonb(v_secondary), true);
  end if;
  return new;
end;
$$;
revoke all on function private.aitask_guard_second_task_assignee() from public, anon, authenticated;

create trigger aitask_01_guard_second_task_assignee
before insert or update of data on public.aitask_entities
for each row when (new.entity_type = 'task')
execute function private.aitask_guard_second_task_assignee();

-- Extend existing task-scoped authorization. Primary-only workflow and
-- acceptance checks keep using assignedTo.
do $migration$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('private.aitask_can_view_task(text,text)',
      '      when private.aitask_is_super_admin(p_workspace_id) then true',
      E'      when private.aitask_is_super_admin(p_workspace_id) then true\n      when private.aitask_is_secondary_task_assignee(p_workspace_id, task.data) then true'),
    ('private.aitask_can_edit_task(text,text)',
      '    select private.aitask_is_super_admin(p_workspace_id)',
      E'    select private.aitask_is_super_admin(p_workspace_id)\n      or private.aitask_is_secondary_task_assignee(p_workspace_id, task.data)'),
    ('private.aitask_can_delete_task(text,text)',
      '  select private.aitask_can_delete_task_legacy_role(p_workspace_id, p_task_id)',
      $sql$  select private.aitask_can_delete_task_legacy_role(p_workspace_id, p_task_id)
    and not exists (
      select 1 from public.aitask_entities task
      where task.workspace_id = p_workspace_id and task.entity_type = 'task' and task.entity_id = p_task_id
        and private.aitask_is_secondary_task_assignee(p_workspace_id, task.data)
    )$sql$),
    ('private.aitask_can_access_service_client(text,text)',
      'and task.assigned_to = private.aitask_member_id(p_workspace_id)',
      E'and (task.assigned_to = private.aitask_member_id(p_workspace_id)\n              or private.aitask_is_secondary_task_assignee(p_workspace_id, task.data))'),
    ('private.aitask_guard_task_stage_progress()',
      $sql$and new.data->>'status'='In Progress'
          and v_old->>'assignedTo'=v_actor)$sql$,
      $sql$and new.data->>'status'='In Progress'
          and (v_old->>'assignedTo'=v_actor or private.aitask_is_secondary_task_assignee(new.workspace_id,v_old)))$sql$),
    ('private.aitask_guard_task_output_files()',
      'new.data->>''assignedTo'' is distinct from v_actor and not private.aitask_is_admin(new.workspace_id)',
      E'new.data->>''assignedTo'' is distinct from v_actor\n      and not private.aitask_is_secondary_task_assignee(new.workspace_id, old.data)\n      and not private.aitask_is_admin(new.workspace_id)'),
    ('private.aitask_guard_task_workflow()',
      '''startDate'', ''assignedTo'', ''department'', ''status''',
      '''startDate'', ''assignedTo'', ''secondaryAssigneeId'', ''department'', ''status'''),
    ('private.aitask_can_sign_task_review(text,jsonb,text)',
      '    private.aitask_review_member_can_lead(p_workspace,p_task,private.aitask_member_id(p_workspace))',
      E'    private.aitask_review_member_can_lead(p_workspace,p_task,private.aitask_member_id(p_workspace))\n    and private.aitask_member_id(p_workspace) is distinct from p_task ->> ''secondaryAssigneeId'''),
    ('private.aitask_task_reviewers(text,jsonb)',
      'and m.id is distinct from p_task->>''assignedTo''',
      'and m.id is distinct from p_task->>''secondaryAssigneeId'' and m.id is distinct from p_task->>''assignedTo'''),
    ('private.aitask_task_reviewers(text,jsonb)',
      'and private.aitask_review_member_can_lead(p_workspace,p_task,m.id))',
      E'and m.id is distinct from p_task->>''secondaryAssigneeId''\n    and private.aitask_review_member_can_lead(p_workspace,p_task,m.id))'),
    ('private.aitask_guard_staff_notification_insert()',
      'and v_target_user <> coalesce(nullif(v_task ->> ''assignedTo'', ''''), '''')',
      E'and v_target_user <> coalesce(nullif(v_task ->> ''assignedTo'', ''''), '''')\n    and v_target_user <> coalesce(nullif(v_task ->> ''secondaryAssigneeId'', ''''), '''')'),
    ('public.aitask_delete_member_account(text,text)',
      $sql$      ) - case when data ->> 'assignedTo' = v_target.id$sql$,
      $sql$          || case when data ->> 'secondaryAssigneeId' = v_target.id
            then jsonb_build_object('secondaryAssigneeId', null) else '{}'::jsonb end
      ) - case when data ->> 'assignedTo' = v_target.id$sql$),
    ('public.aitask_delete_member_account(text,text)',
      $sql$      or data ->> 'assignedBy' = v_target.id$sql$,
      $sql$      or data ->> 'assignedBy' = v_target.id
      or data ->> 'secondaryAssigneeId' = v_target.id$sql$)
  ) as changes(signature, anchor, replacement)
  loop
    definition := pg_get_functiondef(patch.signature::regprocedure);
    if (length(definition) - length(replace(definition, patch.anchor, ''))) / length(patch.anchor) <> 1 then
      raise exception 'Expected one second assignee integration point in %', patch.signature;
    end if;
    execute replace(definition, patch.anchor, patch.replacement);
  end loop;
end;
$migration$;

commit;
