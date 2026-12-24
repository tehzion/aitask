-- Clients can open their own month report once the month is closed. Send the two
-- facts it needs: the date a deliverable was delivered, and whether finished work
-- was on time. No staff names, hand-in times or notes are added.
CREATE OR REPLACE FUNCTION private.aitask_client_deliverable_projection(p_workspace_id text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_strip_nulls(jsonb_build_object(
    'id',p_data->'id','clientId',p_data->'clientId','clientName',p_data->'clientName',
    'planId',p_data->'planId','cycleId',p_data->'cycleId','sequence',p_data->'sequence',
    'title',p_data->'title','status',p_data->'status','deliveredAt',p_data->'deliveredAt','attachments',p_data->'attachments',
    'primaryTaskId', (
      select task.entity_id from public.aitask_entities task
      where task.workspace_id = p_workspace_id
        and task.entity_type = 'task'
        and task.client_id = p_data->>'clientId'
        and coalesce(task.data->>'visibility','client-visible') = 'client-visible'
        and (task.data->>'deliverableId' = p_data->>'id' or task.entity_id in (select jsonb_array_elements_text(coalesce(p_data->'taskIds','[]'::jsonb))))
      order by coalesce((task.data->>'workflowStepOrder')::int, 0) desc, task.entity_id
      limit 1
    )
  ));
$function$;

CREATE OR REPLACE FUNCTION private.aitask_client_task_projection(p_data jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_strip_nulls(jsonb_build_object(
    'id',p_data->'id','clientId',p_data->'clientId','clientName',p_data->'clientName','projectId',p_data->'projectId','projectName',p_data->'projectName',
    'deliverableId',p_data->'deliverableId','visibility',p_data->'visibility',
    'serviceType',p_data->'serviceType','title',p_data->'title','description',p_data->'description',
    'startDate',p_data->'startDate','dueDate',p_data->'dueDate','status',p_data->'status','completionPercentage',p_data->'completionPercentage',
    'outputAttachments',case when p_data->>'status' in('Approved','Completed') then p_data->'outputAttachments' else null end,'attachmentLink',p_data->'attachmentLink','attachmentName',p_data->'attachmentName','website',p_data->'website','facebookPage',p_data->'facebookPage',
    'isCompleted',p_data->'isCompleted','completedAt',p_data->'completedAt','clientApprovalStatus',p_data->'clientApprovalStatus',
    'revisionCount',p_data->'revisionCount','clientRating',p_data->'clientRating',
    -- Yes or no only: judged on the day the work was handed in, as in the agency's
    -- reports. Who handed it in, and when, stays internal.
    'finishedOnTime',(
      select case when pg_input_is_valid(finished.at,'timestamptz')
        then to_char(finished.at::timestamptz at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD') <= p_data->>'dueDate' end
      from (select coalesce(nullif(p_data->'workState'->>'handedInAt',''),nullif(p_data->'workState'->>'reviewRequestedAt',''),nullif(p_data->>'completedAt','')) as at) finished
      where (p_data->'isCompleted' = 'true'::jsonb or p_data->>'status' = 'Completed')
        and p_data->>'status' is distinct from 'Cancelled'
        and p_data->>'dueDate' ~ '^\d{4}-\d{2}-\d{2}$'
    ),
    -- Needed to show "approved automatically on <date>" to the client.
    'updatedAt',p_data->'updatedAt',
    -- Why the expected date moved; who moved it stays internal.
    'dateChange',case when jsonb_typeof(p_data->'dateChange') = 'object' then jsonb_strip_nulls(jsonb_build_object(
      'from',p_data->'dateChange'->'from','reason',p_data->'dateChange'->'reason','changedAt',p_data->'dateChange'->'changedAt')) end,
    'extensionRequest',case when jsonb_typeof(p_data->'extensionRequest') = 'object' then jsonb_strip_nulls(jsonb_build_object(
      'proposedDueDate',p_data->'extensionRequest'->'proposedDueDate','fromDueDate',p_data->'extensionRequest'->'fromDueDate',
      'reason',p_data->'extensionRequest'->'reason','requestedAt',p_data->'extensionRequest'->'requestedAt',
      'status',p_data->'extensionRequest'->'status','decidedAt',p_data->'extensionRequest'->'decidedAt')) end
  ));
$function$;
