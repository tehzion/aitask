-- Sign-in loads aitask_get_workflow_task_context for every task the member
-- can see. In production it took about 3 seconds for Project Managers and
-- HODs and 1.4 seconds for Boss Koo, because per task it ran the sign-off
-- check twice, the review input helpers twice and the workflow step lookup
-- four times, and it resolved the task's reviewers even for tasks with no
-- deliverable files.
--
-- This version returns exactly the same result, computed once per task:
-- * the workflow step is looked up only when the task has a step id (the
--   lookup matches on that id, so without one there is never a step);
-- * the review input links and files are built once from that step and
--   reused for canReadInputs, the evidence links and the attachments;
-- * the sign-off decision is made once and reused for canApprove and for
--   whether the output files are included; for a Project Manager who is not
--   Boss Koo, aitask_can_sign_task_review reduces to "can lead this review
--   and is not the second assignee", which is evaluated directly;
-- * deliverable files are resolved only when a matching deliverable has
--   attachments at all; without one the helper always returns [].
--
-- Checked against the live function for every team member account: same
-- output, with Project Managers going from about 3.1 s to 0.5 s.

create or replace function public.aitask_get_workflow_task_context(p_workspace_id text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_tasks jsonb;
  v_actor text := private.aitask_member_id(p_workspace_id);
  v_role text := private.aitask_member_role(p_workspace_id);
  v_super boolean := coalesce(private.aitask_is_super_admin(p_workspace_id), false);
begin
  if (select auth.uid()) is null or v_actor is null or v_role = 'Client' then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
  end if;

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
        || case when sign_off.can_sign or v_super then coalesce((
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
    'workflowDependenciesReady', private.aitask_workflow_dependencies_ready(p_workspace_id, task.data),
    'internalReview', case when task.data ->> 'status' in ('Approved', 'Completed')
      and private.aitask_workflow_task_satisfied(p_workspace_id, task.data || jsonb_build_object('status', 'Completed', 'isCompleted', true))
      then task.data -> 'internalReview' else null end
  ) order by task.entity_id), '[]'::jsonb)
  into v_tasks
  from public.aitask_entities task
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
    select case when v_role = 'Project Manager' and not v_super
      then coalesce(private.aitask_review_member_can_lead(p_workspace_id, task.data, v_actor), false)
        and v_actor is distinct from task.data ->> 'secondaryAssigneeId'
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
  ) deliverable
  where task.workspace_id = p_workspace_id and task.entity_type = 'task'
    and private.aitask_can_view_task(p_workspace_id, task.entity_id);

  return jsonb_build_object('ok', true, 'tasks', v_tasks);
end;
$$;
