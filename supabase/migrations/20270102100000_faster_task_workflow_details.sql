-- Task workflow details (aitask_get_workflow_task_context) still took about
-- 1 second per load. Measured read only in production for a Project Manager
-- with 171 tasks: 531 ms asking aitask_can_view_task once per task, and 1.2 s
-- asking aitask_can_sign_task_review once per task.
--
-- Same result, less repeated work:
-- * visible tasks come from aitask_rls_visible_entities, the list the row
--   policy already uses (24 ms for the same 171 tasks);
-- * "can lead this review" is asked once per department, project and
--   responsible HOD, not once per task;
-- * for the Super Admin, who gives no reason here, aitask_can_sign_task_review
--   reduces to "can lead, and is not on the task or its requester";
-- * for an HOD, when nobody is covering the review, it also needs the task to
--   use HOD approval; with a cover the full check still runs;
-- * files, earlier steps and internal reviews are looked up only for tasks
--   that have any.

CREATE OR REPLACE FUNCTION public.aitask_get_workflow_task_context(p_workspace_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tasks jsonb;
  v_actor text := private.aitask_member_id(p_workspace_id);
  v_role text := private.aitask_member_role(p_workspace_id);
  v_super boolean := coalesce(private.aitask_is_super_admin(p_workspace_id), false);
begin
  if (select auth.uid()) is null or v_actor is null or v_role = 'Client' then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
  end if;

  with visible as materialized (
    select task.entity_id, task.data
    from public.aitask_entities task
    where task.workspace_id = p_workspace_id and task.entity_type = 'task'
      and task.entity_id in (
        select seen.entity_id from private.aitask_rls_visible_entities() seen
        where seen.kind = 'task' and seen.workspace_id = p_workspace_id)
  ),
  -- The only fields aitask_review_member_can_lead reads. The people on a task
  -- matter to it only when the task has no project.
  keyed as materialized (
    select visible.entity_id, visible.data,
      jsonb_build_object(
        'department', visible.data ->> 'department',
        'projectId', visible.data ->> 'projectId',
        'responsibleHodId', visible.data ->> 'responsibleHodId')
      || case when nullif(btrim(visible.data ->> 'projectId'), '') is null then jsonb_build_object(
        'createdBy', visible.data ->> 'createdBy',
        'assignedTo', visible.data ->> 'assignedTo',
        'assignedBy', visible.data ->> 'assignedBy',
        'clientName', visible.data ->> 'clientName') else '{}'::jsonb end as lead_key
    from visible
  ),
  leads as materialized (
    select distinct_key.lead_key,
      coalesce(private.aitask_review_member_can_lead(p_workspace_id, distinct_key.lead_key, v_actor), false) as can_lead
    from (select distinct keyed.lead_key from keyed) distinct_key
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', task.entity_id,
    'reviewAccess', jsonb_build_object(
      'actorId', v_actor,
      'canReadInputs', (jsonb_array_length(inputs.links) > 0 or jsonb_array_length(inputs.files) > 0),
      'expiresAt', task.data -> 'reviewCover' -> 'expiresAt',
      'canApprove', sign_off.can_sign),
    'reviewEvidence', jsonb_build_object(
      'actorId', v_actor,
      'attachments',
        case when deliverable.has_files then private.aitask_task_review_deliverable_files(p_workspace_id, task.data) else '[]'::jsonb end
        || case when (sign_off.can_sign or v_super) and coalesce(task.data -> 'outputAttachments', '[]'::jsonb) <> '[]'::jsonb then coalesce((
             select jsonb_agg(file)
             from jsonb_array_elements(coalesce(task.data -> 'outputAttachments', '[]'::jsonb)) file
             join storage.objects object on object.bucket_id = 'client-service-files' and object.name = file ->> 'path'
             where private.aitask_can_view_task(p_workspace_id, task.data ->> 'id')), '[]'::jsonb)
           else '[]'::jsonb end
        || inputs.files,
      'links', inputs.links),
    'workflowStepKind', step.kind,
    'workflowOutputVersion', case when task.data ->> 'generatedFromDeliverable' = 'true' or coalesce(task.data ->> 'workflowStepId', '') <> ''
      then coalesce((task.data ->> 'workflowOutputVersion')::bigint, 1) else null end,
    'workflowDependenciesReady', case when coalesce(task.data -> 'predecessorTaskIds', '[]'::jsonb) = '[]'::jsonb then true
      else private.aitask_workflow_dependencies_ready(p_workspace_id, task.data) end,
    'internalReview', case when task.data -> 'internalReview' is not null and task.data ->> 'status' in ('Approved', 'Completed')
      and private.aitask_workflow_task_satisfied(p_workspace_id, task.data || jsonb_build_object('status', 'Completed', 'isCompleted', true))
      then task.data -> 'internalReview' else null end
  ) order by task.entity_id), '[]'::jsonb)
  into v_tasks
  from keyed task
  join leads on leads.lead_key = task.lead_key
  -- "offset 0" keeps each value computed once per task instead of being
  -- copied into every place it is used.
  cross join lateral (
    select case when coalesce(task.data ->> 'workflowStepId', '') = '' then null
      else private.aitask_workflow_step(p_workspace_id, task.data) ->> 'kind' end as kind
    offset 0
  ) step
  cross join lateral (
    select
      case when step.kind = 'internal_review' then private.aitask_task_review_input_links_for_step(p_workspace_id, task.data) else '[]'::jsonb end as links,
      case when step.kind = 'internal_review' then private.aitask_task_review_input_files_for_step(p_workspace_id, task.data) else '[]'::jsonb end as files
    offset 0
  ) inputs
  cross join lateral (
    select case
      when not leads.can_lead or v_actor is not distinct from task.data ->> 'secondaryAssigneeId' then false
      when v_super then v_actor is distinct from task.data ->> 'assignedTo'
        and v_actor is distinct from task.data -> 'workState' ->> 'reviewRequestedBy'
      when v_role = 'Project Manager' then true
      when coalesce(task.data -> 'reviewCover' ->> 'reviewerId', '') = '' then v_actor is distinct from task.data ->> 'assignedTo'
        and v_actor is distinct from task.data -> 'workState' ->> 'reviewRequestedBy'
        and coalesce(private.aitask_effective_task_approval_mode(p_workspace_id, task.data) = 'hod', false)
      else private.aitask_can_sign_task_review(p_workspace_id, task.data) end as can_sign
    offset 0
  ) sign_off
  cross join lateral (
    select exists (
      select 1 from public.aitask_entities output
      where output.workspace_id = p_workspace_id and output.entity_type = 'deliverable'
        and output.client_id = task.data ->> 'clientId'
        and (output.entity_id = task.data ->> 'deliverableId'
          or (nullif(task.data ->> 'deliverableId', '') is null and coalesce(output.data -> 'taskIds', '[]'::jsonb) ? task.entity_id))
        and jsonb_typeof(output.data -> 'attachments') = 'array'
        and jsonb_array_length(output.data -> 'attachments') > 0
    ) as has_files
    offset 0
  ) deliverable;

  return jsonb_build_object('ok', true, 'tasks', v_tasks);
end;
$function$;
