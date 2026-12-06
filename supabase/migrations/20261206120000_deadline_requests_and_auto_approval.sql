-- Marketplace-style delivery rules for client work.
--
-- 1. Deadline extension requests. A PM asks the client to accept a later due
--    date (task.extensionRequest). The client sees the request in the portal
--    and answers through public.aitask_client_decide_extension, which moves
--    the date only on acceptance and tells the PM who asked. Clients still
--    cannot edit tasks directly.
-- 2. Automatic approval. A delivery the client leaves unanswered is approved
--    by the server after 7 days, with a warning to the client after 5 days,
--    the way a marketplace completes an order the buyer does not answer.
--    The approval is recorded as automatic and the team is told.
--
-- Team-only comments need no change here: the client portal already leaves
-- out comments marked visibility = 'internal'.

-- 1a. The client portal shows the request, but not who on the team made it.
create or replace function private.aitask_client_task_projection(p_data jsonb)
returns jsonb
language sql
immutable
set search_path to ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id',p_data->'id','clientId',p_data->'clientId','clientName',p_data->'clientName','projectId',p_data->'projectId','projectName',p_data->'projectName',
    'deliverableId',p_data->'deliverableId','visibility',p_data->'visibility',
    'serviceType',p_data->'serviceType','title',p_data->'title','description',p_data->'description',
    'startDate',p_data->'startDate','dueDate',p_data->'dueDate','status',p_data->'status','completionPercentage',p_data->'completionPercentage',
    'outputAttachments',case when p_data->>'status' in('Approved','Completed') then p_data->'outputAttachments' else null end,'attachmentLink',p_data->'attachmentLink','attachmentName',p_data->'attachmentName','website',p_data->'website','facebookPage',p_data->'facebookPage',
    'isCompleted',p_data->'isCompleted','completedAt',p_data->'completedAt','clientApprovalStatus',p_data->'clientApprovalStatus',
    'revisionCount',p_data->'revisionCount','clientRating',p_data->'clientRating',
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
$$;

-- 1b. The client's answer.
create or replace function public.aitask_client_decide_extension(
  p_workspace_id text,
  p_task_id text,
  p_accept boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member_id text := private.aitask_member_id(p_workspace_id);
  v_client_key text := private.aitask_member_client_key(p_workspace_id);
  v_member_name text;
  v_data jsonb;
  v_request jsonb;
  v_now text := to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_requested_by text;
  v_notification_id text;
  v_title text;
begin
  if p_accept is null
    or private.aitask_member_role(p_workspace_id) is distinct from 'Client'
    or v_member_id is null
    or coalesce(v_client_key, '') = '' then
    raise insufficient_privilege using message = 'Only the client can answer this request.';
  end if;

  select task.data into v_data
  from public.aitask_entities task
  where task.workspace_id = p_workspace_id
    and task.entity_type = 'task'
    and task.entity_id = p_task_id
  for update;

  if v_data is null
    or lower(btrim(coalesce(v_data ->> 'clientName', ''))) <> v_client_key
    or coalesce(v_data ->> 'visibility', 'client-visible') = 'internal' then
    raise insufficient_privilege using message = 'Only the client can answer this request.';
  end if;

  v_request := v_data -> 'extensionRequest';
  if jsonb_typeof(v_request) <> 'object' or v_request ->> 'status' <> 'pending' then
    raise check_violation using message = 'This request was already answered or withdrawn.';
  end if;
  if coalesce(v_data ->> 'status', '') in ('Completed', 'Cancelled')
    or coalesce(v_data ->> 'isCompleted', 'false') = 'true' then
    raise check_violation using message = 'This work is already finished.';
  end if;
  if coalesce(v_request ->> 'proposedDueDate', '') !~ '^\d{4}-\d{2}-\d{2}$'
    or coalesce(v_data ->> 'dueDate', '') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise check_violation using message = 'This request has no valid date.';
  end if;
  -- The team moved the date after asking; this request is out of date.
  if v_request ->> 'fromDueDate' is distinct from v_data ->> 'dueDate' then
    raise check_violation using message = 'The date changed since this request was made.';
  end if;

  v_requested_by := nullif(btrim(v_request ->> 'requestedBy'), '');
  v_request := v_request || jsonb_build_object('status', case when p_accept then 'accepted' else 'declined' end, 'decidedAt', v_now);
  if p_accept then
    v_data := v_data || jsonb_build_object(
      'dueDate', v_request ->> 'proposedDueDate',
      'dateChange', jsonb_strip_nulls(jsonb_build_object(
        'from', v_data ->> 'dueDate',
        'reason', left(coalesce(v_request ->> 'reason', ''), 200),
        'changedBy', v_requested_by,
        'changedAt', v_now)),
      'dueReminderSent', false
    );
  end if;
  v_data := v_data || jsonb_build_object('extensionRequest', v_request, 'updatedAt', v_now);

  perform set_config('aitask.command_type', 'extension.decide', true);
  perform set_config('aitask.server_notification', 'true', true);
  update public.aitask_entities
  set data = v_data
  where workspace_id = p_workspace_id and entity_type = 'task' and entity_id = p_task_id;

  -- Tell the person who asked, if they are still on the team.
  select member.name into v_member_name
  from public.aitask_members member
  where member.workspace_id = p_workspace_id and member.id = v_member_id;
  if exists (
    select 1 from public.aitask_members member
    where member.workspace_id = p_workspace_id and member.id = v_requested_by and member.role <> 'Client'
  ) then
    v_title := case when p_accept then 'New date accepted' else 'New date declined' end;
    v_notification_id := 'N-extension-' || p_task_id || '-' || to_char(clock_timestamp() at time zone 'utc', 'YYYYMMDDHH24MISSMS');
    insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
    values (p_workspace_id, 'notification', v_notification_id, p_task_id, jsonb_build_object(
      'id', v_notification_id,
      'targetUserId', v_requested_by,
      'title', v_title,
      'message', left(coalesce(v_member_name, 'The client'), 120)
        || case when p_accept
          then ' accepted moving "' || left(coalesce(v_data ->> 'title', 'Task'), 160) || '" to ' || (v_request ->> 'proposedDueDate') || '.'
          else ' declined moving "' || left(coalesce(v_data ->> 'title', 'Task'), 160) || '". It is still due ' || (v_data ->> 'dueDate') || '.'
        end,
      'route', jsonb_build_object('page', 'tasks', 'entityId', p_task_id),
      'iconType', case when p_accept then 'success' else 'alert' end,
      'category', 'deadline',
      'importance', case when p_accept then 'informational' else 'action' end,
      'isRead', false,
      'readByUserIds', '[]'::jsonb,
      'createdAt', v_now))
    on conflict (workspace_id, entity_type, entity_id) do nothing;
  end if;

  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  return jsonb_build_object('ok', true, 'dueDate', v_data ->> 'dueDate', 'status', v_request ->> 'status');
end;
$$;
revoke all on function public.aitask_client_decide_extension(text, text, boolean) from public, anon;
grant execute on function public.aitask_client_decide_extension(text, text, boolean) to authenticated;

-- 2. Approve deliveries the client leaves unanswered. "Waiting since" is the
--    task's completedAt, else its updatedAt, as the app shows it; a team edit
--    to the delivery restarts the clock.
create or replace function private.aitask_auto_approve_silent_deliveries(
  p_workspace_id text,
  p_now timestamptz default now(),
  p_days integer default 7,
  p_warning_days integer default 5
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_task record;
  v_since timestamptz;
  v_since_text text;
  v_title text;
  v_client text;
  v_now text := to_char(p_now at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_stamp text := to_char(p_now at time zone 'utc', 'YYYYMMDDHH24MISS');
  v_id text;
  v_recipient record;
  v_approved integer := 0;
begin
  select coalesce(nullif(workspace.reminder_timezone, ''), 'Asia/Kuala_Lumpur') into v_tz
  from public.aitask_workspaces workspace where workspace.id = p_workspace_id;
  if v_tz is null then return 0; end if;

  perform set_config('aitask.server_notification', 'true', true);
  perform set_config('aitask.command_type', 'approval.auto', true);

  for v_task in
    select task.entity_id, task.data, task.updated_at
    from public.aitask_entities task
    where task.workspace_id = p_workspace_id
      and task.entity_type = 'task'
      and coalesce(task.data ->> 'visibility', 'client-visible') <> 'internal'
      and nullif(btrim(task.data ->> 'clientName'), '') is not null
      and coalesce(task.data ->> 'status', '') not in ('Cancelled', 'Waiting Approval')
      and coalesce(task.data ->> 'clientApprovalStatus', 'Pending') <> 'Approved'
      and (task.data ->> 'status' in ('Approved', 'Completed') or coalesce(task.data ->> 'isCompleted', 'false') = 'true')
    order by task.entity_id
    for update
  loop
    v_since_text := coalesce(nullif(v_task.data ->> 'completedAt', ''), nullif(v_task.data ->> 'updatedAt', ''));
    begin
      v_since := coalesce(v_since_text::timestamptz, v_task.updated_at);
    exception when others then
      v_since := v_task.updated_at;
    end;
    v_title := left(coalesce(v_task.data ->> 'title', 'Task'), 160);
    v_client := left(btrim(v_task.data ->> 'clientName'), 120);

    if p_now >= v_since + make_interval(days => p_days) then
      update public.aitask_entities
      set data = data || jsonb_build_object('clientApprovalStatus', 'Approved', 'updatedAt', v_now)
      where workspace_id = p_workspace_id and entity_type = 'task' and entity_id = v_task.entity_id;

      v_id := 'A-auto-' || v_task.entity_id || '-' || v_stamp;
      insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
      values (p_workspace_id, 'approval', v_id, v_task.entity_id, jsonb_build_object(
        'id', v_id, 'taskId', v_task.entity_id, 'userId', 'system', 'status', 'Approved',
        'note', 'Approved automatically: no reply within ' || p_days || ' days.',
        'automatic', true, 'createdAt', v_now))
      on conflict (workspace_id, entity_type, entity_id) do nothing;

      for v_recipient in
        select recipient.member_id from private.aitask_task_notification_recipients(p_workspace_id, v_task.data) recipient
      loop
        v_id := 'N-autoapproved-' || v_task.entity_id || '-' || v_stamp || '-' || v_recipient.member_id;
        insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
        values (p_workspace_id, 'notification', v_id, v_task.entity_id, jsonb_build_object(
          'id', v_id, 'targetUserId', v_recipient.member_id,
          'title', 'Approved automatically',
          'message', '"' || v_title || '" was approved automatically after ' || p_days || ' days without a reply from ' || v_client || '.',
          'route', jsonb_build_object('page', 'tasks', 'entityId', v_task.entity_id),
          'iconType', 'success', 'category', 'review', 'importance', 'informational',
          'isRead', false, 'readByUserIds', '[]'::jsonb, 'createdAt', v_now))
        on conflict (workspace_id, entity_type, entity_id) do nothing;
      end loop;

      v_id := 'N-autoapproved-client-' || v_task.entity_id || '-' || v_stamp;
      insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
      values (p_workspace_id, 'notification', v_id, v_task.entity_id, jsonb_build_object(
        'id', v_id, 'targetClient', v_task.data ->> 'clientName',
        'title', 'Approved automatically',
        'message', '"' || v_title || '" was approved automatically because there was no reply in ' || p_days || ' days.',
        'route', jsonb_build_object('page', 'tasks', 'entityId', v_task.entity_id),
        'iconType', 'success', 'category', 'review', 'importance', 'informational',
        'isRead', false, 'readByUserIds', '[]'::jsonb, 'createdAt', v_now))
      on conflict (workspace_id, entity_type, entity_id) do nothing;
      v_approved := v_approved + 1;
    elsif p_now >= v_since + make_interval(days => p_warning_days) then
      -- One warning per delivery round: the id is tied to when it started waiting.
      v_id := 'N-autoapprove-warning-' || v_task.entity_id || '-' || to_char(v_since at time zone 'utc', 'YYYYMMDDHH24MISS');
      insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
      values (p_workspace_id, 'notification', v_id, v_task.entity_id, jsonb_build_object(
        'id', v_id, 'targetClient', v_task.data ->> 'clientName',
        'title', 'Review needed soon',
        'message', '"' || v_title || '" will be approved automatically on '
          || to_char((v_since + make_interval(days => p_days)) at time zone v_tz, 'YYYY-MM-DD') || ' unless you reply.',
        'route', jsonb_build_object('page', 'tasks', 'entityId', v_task.entity_id),
        'iconType', 'alert', 'category', 'review', 'importance', 'action',
        'isRead', false, 'readByUserIds', '[]'::jsonb, 'createdAt', v_now))
      on conflict (workspace_id, entity_type, entity_id) do nothing;
    end if;
  end loop;

  if v_approved > 0 then
    update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  end if;
  return v_approved;
end;
$$;
revoke all on function private.aitask_auto_approve_silent_deliveries(text, timestamptz, integer, integer) from public, anon, authenticated;
grant execute on function private.aitask_auto_approve_silent_deliveries(text, timestamptz, integer, integer) to service_role;

create or replace function private.aitask_auto_approve_all_silent_deliveries(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace record;
  v_total integer := 0;
begin
  for v_workspace in select id from public.aitask_workspaces loop
    v_total := v_total + private.aitask_auto_approve_silent_deliveries(v_workspace.id, p_now);
  end loop;
  return v_total;
end;
$$;
revoke all on function private.aitask_auto_approve_all_silent_deliveries(timestamptz) from public, anon, authenticated;
grant execute on function private.aitask_auto_approve_all_silent_deliveries(timestamptz) to service_role;

create extension if not exists pg_cron;
select cron.schedule(
  'aitask-auto-approve-silent-deliveries',
  '41 * * * *',
  $$select private.aitask_auto_approve_all_silent_deliveries();$$
)
where not exists (
  select 1 from cron.job where jobname = 'aitask-auto-approve-silent-deliveries'
);
