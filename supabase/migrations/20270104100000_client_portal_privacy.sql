-- What a client login may read in the portal.
-- * A team comment is shown only when it was marked for the client. Before, a
--   comment with no mark was shown, so any unmarked note counted as public.
-- * Staff member ids are replaced by 'agency', and notes the team wrote when it
--   recorded a client's decision are left out.
-- * Plans, months and their services list the fields to send, instead of
--   removing the known private ones, so a new private field stays private.

-- The id of a client login of this company, or 'agency' for anyone else.
create or replace function private.aitask_client_visible_author(p_workspace_id text, p_client_key text, p_user_id text)
 returns text
 language sql
 stable
 set search_path to ''
as $function$
  select case when exists (
    select 1 from public.aitask_members member
    where member.workspace_id = p_workspace_id and member.id = p_user_id and member.role = 'Client'
      and lower(btrim(coalesce(member.client_name, ''))) = p_client_key
  ) then p_user_id else 'agency' end;
$function$;

-- Files keep everything needed to open them, not who uploaded them.
create or replace function private.aitask_client_attachments(p_attachments jsonb)
 returns jsonb
 language sql
 immutable
 set search_path to ''
as $function$
  select case when jsonb_typeof(p_attachments) = 'array' then coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', file->'id', 'bucket', file->'bucket', 'path', file->'path', 'fileName', file->'fileName',
      'mimeType', file->'mimeType', 'sizeBytes', file->'sizeBytes', 'uploadedAt', file->'uploadedAt', 'uploadedBy', '')) order by position)
    from jsonb_array_elements(p_attachments) with ordinality as files(file, position)
    where jsonb_typeof(file) = 'object'), '[]'::jsonb) end;
$function$;

create or replace function private.aitask_public_service_items(p_items jsonb)
 returns jsonb
 language sql
 immutable
 set search_path to ''
as $function$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id', item->'id', 'name', item->'name', 'quantity', item->'quantity', 'unit', item->'unit',
    'platforms', item->'platforms', 'oneOff', item->'oneOff')) order by position), '[]'::jsonb)
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as items(item, position);
$function$;

create or replace function private.aitask_client_plan_projection(p_data jsonb)
 returns jsonb
 language sql
 immutable
 set search_path to ''
as $function$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', p_data->'id', 'clientId', p_data->'clientId', 'clientName', p_data->'clientName', 'name', p_data->'name',
    'origin', p_data->'origin', 'revision', p_data->'revision', 'status', p_data->'status', 'currency', p_data->'currency',
    'startDate', p_data->'startDate', 'contractEndDate', p_data->'contractEndDate', 'billingDay', p_data->'billingDay',
    'nextCycleStart', p_data->'nextCycleStart', 'createdAt', p_data->'createdAt'))
    || jsonb_build_object('serviceItems', private.aitask_public_service_items(p_data->'serviceItems'));
$function$;

create or replace function private.aitask_client_cycle_projection(p_data jsonb)
 returns jsonb
 language sql
 immutable
 set search_path to ''
as $function$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', p_data->'id', 'clientId', p_data->'clientId', 'clientName', p_data->'clientName', 'planId', p_data->'planId',
    'planRevision', p_data->'planRevision', 'periodStart', p_data->'periodStart', 'periodEnd', p_data->'periodEnd',
    'status', p_data->'status', 'currency', p_data->'currency', 'publishedAt', p_data->'publishedAt', 'createdAt', p_data->'createdAt'))
    || jsonb_build_object('serviceItems', private.aitask_public_service_items(p_data->'serviceItems'));
$function$;

create or replace function private.aitask_client_cycle_comment_projection(p_workspace_id text, p_client_key text, p_data jsonb)
 returns jsonb
 language sql
 stable
 set search_path to ''
as $function$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', p_data->'id', 'clientId', p_data->'clientId', 'clientName', p_data->'clientName', 'cycleId', p_data->'cycleId',
    'userId', private.aitask_client_visible_author(p_workspace_id, p_client_key, p_data->>'userId'),
    'text', p_data->'text', 'visibility', p_data->'visibility', 'createdAt', p_data->'createdAt'))
    || jsonb_build_object('attachments', coalesce(private.aitask_client_attachments(p_data->'attachments'), '[]'::jsonb));
$function$;

revoke all on function private.aitask_client_visible_author(text, text, text) from public, anon, authenticated, service_role;
revoke all on function private.aitask_client_attachments(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.aitask_client_plan_projection(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.aitask_client_cycle_projection(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.aitask_client_cycle_comment_projection(text, text, jsonb) from public, anon, authenticated, service_role;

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
    'outputAttachments',case when p_data->>'status' in('Approved','Completed') then private.aitask_client_attachments(p_data->'outputAttachments') else null end,'attachmentLink',p_data->'attachmentLink','attachmentName',p_data->'attachmentName','website',p_data->'website','facebookPage',p_data->'facebookPage',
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

CREATE OR REPLACE FUNCTION private.aitask_client_deliverable_projection(p_workspace_id text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_strip_nulls(jsonb_build_object(
    'id',p_data->'id','clientId',p_data->'clientId','clientName',p_data->'clientName',
    'planId',p_data->'planId','cycleId',p_data->'cycleId','sequence',p_data->'sequence',
    'title',p_data->'title','status',p_data->'status','deliveredAt',p_data->'deliveredAt','attachments',private.aitask_client_attachments(p_data->'attachments'),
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

CREATE OR REPLACE FUNCTION public.aitask_read_client_portal(p_workspace_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_member public.aitask_members%rowtype; v_key text; v_client_id text; v_client_count integer;
  v_tasks jsonb; v_projects jsonb; v_clients jsonb; v_contacts jsonb;
  v_plans jsonb; v_cycles jsonb; v_deliverables jsonb; v_comments jsonb;
  v_task_comments jsonb; v_task_approvals jsonb;
begin
  if (select auth.uid()) is null then raise insufficient_privilege using message='Authentication required.'; end if;
  select member.* into v_member from public.aitask_members member
    where member.workspace_id=p_workspace_id
      and member.auth_user_id=(select auth.uid())
      and member.role = 'Client'
    limit 1;
  if not found then raise insufficient_privilege using message='Client workspace membership required.'; end if;
  v_key:=lower(btrim(coalesce(v_member.client_name,'')));
  select count(*) into v_client_count
  from public.aitask_entities client
  where client.workspace_id=p_workspace_id and client.entity_type='client' and client.client_key=v_key;
  if v_client_count <> 1 then
    raise insufficient_privilege using message='Client workspace mapping is unavailable.';
  end if;
  select entity_id into v_client_id from public.aitask_entities where workspace_id=p_workspace_id and entity_type='client' and client_key=v_key limit 1;
  select coalesce(jsonb_agg(private.aitask_client_task_projection(data)||jsonb_build_object('version',version,'updatedAt',updated_at) order by updated_at desc),'[]') into v_tasks from public.aitask_entities
    where workspace_id=p_workspace_id and entity_type='task' and client_key=v_key
      and coalesce(data->>'visibility','client-visible')='client-visible'
      and (coalesce(data->>'serviceCycleId','')='' or exists(select 1 from public.aitask_entities cycle where cycle.workspace_id=p_workspace_id and cycle.entity_type='service_cycle' and cycle.entity_id=(aitask_entities.data->>'serviceCycleId') and cycle.data->>'status' in ('Published','Completed')));
  select coalesce(jsonb_agg(private.aitask_client_project_projection(data)||jsonb_build_object('version',version,'updatedAt',updated_at) order by updated_at desc),'[]') into v_projects from public.aitask_entities where workspace_id=p_workspace_id and entity_type='project' and client_key=v_key;
  select coalesce(jsonb_agg(private.aitask_client_profile_projection(data)||jsonb_build_object('version',version,'updatedAt',updated_at, 'awaitingPublication', exists (select 1 from public.aitask_entities draft join public.aitask_entities plan on plan.workspace_id=draft.workspace_id and plan.entity_type='client_plan' and plan.entity_id=draft.data->>'planId' where draft.workspace_id=p_workspace_id and draft.entity_type='service_cycle' and draft.client_id=v_client_id and plan.client_id=v_client_id and plan.data->>'status'='Active' and draft.data->>'status'='Draft' and draft.period_start <= timezone('Asia/Kuala_Lumpur',now())::date and case when coalesce(draft.data->>'periodEnd','') ~ '^\d{4}-\d{2}-\d{2}$' and pg_input_is_valid(draft.data->>'periodEnd','date') then (draft.data->>'periodEnd')::date end >= timezone('Asia/Kuala_Lumpur',now())::date))),'[]') into v_clients from public.aitask_entities where workspace_id=p_workspace_id and entity_type='client' and client_key=v_key;
  v_contacts := '[]'::jsonb;
  select coalesce(jsonb_agg(private.aitask_client_plan_projection(data)||jsonb_build_object('version',version,'updatedAt',updated_at)),'[]') into v_plans from public.aitask_entities where workspace_id=p_workspace_id and entity_type='client_plan' and client_id=v_client_id and data->>'status'='Active';
  select coalesce(jsonb_agg(private.aitask_client_cycle_projection(data)||jsonb_build_object('version',version,'updatedAt',updated_at,'paymentStatus',private.aitask_cycle_payment_status(workspace_id,entity_id)) order by period_start desc),'[]') into v_cycles from public.aitask_entities where workspace_id=p_workspace_id and entity_type='service_cycle' and client_id=v_client_id and data->>'status' in ('Published','Completed');
  select coalesce(jsonb_agg(private.aitask_client_deliverable_projection(p_workspace_id,data)||jsonb_build_object('version',version,'updatedAt',updated_at)),'[]') into v_deliverables from public.aitask_entities where workspace_id=p_workspace_id and entity_type='deliverable' and client_id=v_client_id and exists(select 1 from public.aitask_entities cycle where cycle.workspace_id=p_workspace_id and cycle.entity_type='service_cycle' and cycle.entity_id=aitask_entities.cycle_id and cycle.data->>'status' in ('Published','Completed'));
  select coalesce(jsonb_agg(private.aitask_client_cycle_comment_projection(workspace_id,v_key,data)||jsonb_build_object('version',version,'updatedAt',updated_at)),'[]') into v_comments from public.aitask_entities where workspace_id=p_workspace_id and entity_type='cycle_comment' and client_id=v_client_id and data->>'visibility'='client-visible' and exists(select 1 from public.aitask_entities cycle where cycle.workspace_id=p_workspace_id and cycle.entity_type='service_cycle' and cycle.entity_id=aitask_entities.cycle_id and cycle.data->>'status' in ('Published','Completed'));
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',comment.entity_id,'taskId',comment.parent_id,'userId',private.aitask_client_visible_author(p_workspace_id,v_key,comment.data->>'userId'),'text',comment.data->>'text','visibility','client-visible','createdAt',comment.data->>'createdAt','version',comment.version,'updatedAt',comment.updated_at)) order by comment.data->>'createdAt'),'[]') into v_task_comments
    from public.aitask_entities comment
    where comment.workspace_id=p_workspace_id and comment.entity_type='comment' and comment.parent_id is not null
      and (comment.data->>'userId'=v_member.id
        -- A team comment reaches the client only when it was sent to them; one
        -- with no mark stays with the team.
        or comment.data->>'visibility'='client-visible'
        or (coalesce(comment.data->>'visibility','')<>'internal'
          and private.aitask_client_visible_author(p_workspace_id,v_key,comment.data->>'userId')<>'agency'))
      and exists (select 1 from jsonb_array_elements(v_tasks) visible_task where visible_task->>'id'=comment.parent_id);
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',approval.entity_id,'taskId',approval.parent_id,'userId',private.aitask_client_visible_author(p_workspace_id,v_key,approval.data->>'userId'),'status',approval.data->>'status',
      -- What the team wrote when it recorded a decision stays with the team.
      'note',case when private.aitask_client_visible_author(p_workspace_id,v_key,approval.data->>'userId')<>'agency' then approval.data->>'note' end,'createdAt',approval.data->>'createdAt','version',approval.version,'updatedAt',approval.updated_at)) order by approval.data->>'createdAt'),'[]') into v_task_approvals
    from public.aitask_entities approval
    where approval.workspace_id=p_workspace_id and approval.entity_type='approval' and approval.parent_id is not null
      and exists (select 1 from jsonb_array_elements(v_tasks) visible_task where visible_task->>'id'=approval.parent_id);
  select coalesce(jsonb_agg(visible_task.value||jsonb_build_object('revisionCount',(
      select count(*) from jsonb_array_elements(v_task_approvals) decision
      where decision->>'taskId'=visible_task.value->>'id' and decision->>'status'='Rejected'
    )) order by visible_task.ordinality),'[]') into v_tasks
    from jsonb_array_elements(v_tasks) with ordinality as visible_task(value, ordinality);
  return jsonb_build_object('workspaceId',p_workspace_id,'clientName',v_member.client_name,'tasks',v_tasks,'projects',v_projects,'clients',v_clients,'contacts',v_contacts,'clientPlans',v_plans,'serviceCycles',v_cycles,'deliverables',v_deliverables,'cycleComments',v_comments,'taskComments',v_task_comments,'taskApprovals',v_task_approvals);
end;
$function$;
