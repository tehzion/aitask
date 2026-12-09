-- Staff may move task dates again (client feedback, 9 Dec 2026).
-- Reverses rule 1 of 20261207100000: the guard that refused Staff date changes.
-- The app tells the people accountable for the task when Staff move a date.
drop trigger if exists aitask_01_guard_staff_task_dates on public.aitask_entities;
drop function if exists private.aitask_guard_staff_task_dates();

-- A PM is reminded at most once per calendar day. The reminder id used the
-- number of days waited, which can change between two runs on the same day.
create or replace function private.aitask_generate_approval_wait_reminders(p_workspace_id text, p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_timezone text;
  v_generated integer := 0;
  v_inserted integer;
  v_task record;
  v_recipient record;
  v_mode text;
  v_since timestamptz;
  v_days integer;
  v_title text;
  v_client text;
  v_notification_id text;
  v_created_at text := to_char(p_now at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select coalesce(nullif(btrim(workspace.reminder_timezone), ''), 'Asia/Kuala_Lumpur')
    into v_timezone from public.aitask_workspaces workspace where workspace.id = p_workspace_id;
  if v_timezone is null then return 0; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = v_timezone) then
    v_timezone := 'Asia/Kuala_Lumpur';
  end if;
  if extract(hour from (p_now at time zone v_timezone)) not between 9 and 17 then return 0; end if;

  perform set_config('aitask.server_notification', 'true', true);
  perform set_config('aitask.command_type', 'reminder.generate', true);

  for v_task in
    select task.entity_id as task_id, task.data
    from public.aitask_entities task
    where task.workspace_id = p_workspace_id
      and task.entity_type = 'task'
      and coalesce(task.data ->> 'isCompleted', 'false') <> 'true'
      and task.data ->> 'status' in ('Waiting Approval', 'Approved')
  loop
    -- Waiting Approval is the PM's decision unless the HOD reviews first.
    if v_task.data ->> 'status' = 'Waiting Approval' then
      v_mode := case
        when nullif(v_task.data ->> 'approvalMode', '') is not null and v_task.data ->> 'approvalMode' <> 'inherit' then v_task.data ->> 'approvalMode'
        when v_task.data ->> 'approvalMode' = 'inherit' then coalesce((
          select nullif(project.data ->> 'defaultApprovalMode', '') from public.aitask_entities project
          where project.workspace_id = p_workspace_id and project.entity_type = 'project'
            and project.entity_id = nullif(btrim(v_task.data ->> 'projectId'), '')
          limit 1), 'none')
        when v_task.data ->> 'requiresInternalApproval' = 'false' then 'none'
        else 'hod'
      end;
      if v_mode = 'hod' then continue; end if;
    end if;

    begin
      v_since := case when v_task.data ->> 'status' = 'Waiting Approval'
        then (v_task.data -> 'workState' ->> 'reviewRequestedAt')::timestamptz
        else (v_task.data -> 'reviewDecision' ->> 'reviewedAt')::timestamptz end;
    exception when others then
      continue;
    end;
    if v_since is null or p_now - v_since <= interval '24 hours' then continue; end if;

    v_days := floor(extract(epoch from (p_now - v_since)) / 86400)::integer;
    v_title := left(coalesce(v_task.data ->> 'title', 'Task'), 160);
    v_client := left(coalesce(nullif(btrim(v_task.data ->> 'clientName'), ''), 'the client'), 160);

    for v_recipient in
      select recipient.member_id
      from private.aitask_task_notification_recipients(p_workspace_id, v_task.data) recipient
      join public.aitask_members member on member.workspace_id = p_workspace_id and member.id = recipient.member_id
      where not recipient.is_boss and member.role = 'Project Manager'
    loop
      v_notification_id := 'N-approval-wait-' || v_task.task_id || '-' || to_char(v_since at time zone 'UTC', 'YYYYMMDDHH24MISS')
        || '-' || to_char(p_now at time zone v_timezone, 'YYYYMMDD') || '-' || v_recipient.member_id;
      insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
      values (p_workspace_id, 'notification', v_notification_id, v_task.task_id, jsonb_build_object(
        'id', v_notification_id,
        'targetUserId', v_recipient.member_id,
        'title', 'Waiting for Your Approval',
        'message', '"' || v_title || '" for ' || v_client || ' has been waiting for your approval since '
          || to_char(v_since at time zone v_timezone, 'DD Mon YYYY') || '.',
        'route', jsonb_build_object('page', 'tasks', 'entityId', v_task.task_id),
        'iconType', 'alert',
        'category', 'review',
        'importance', 'action',
        'isRead', false,
        'readByUserIds', '[]'::jsonb,
        'createdAt', v_created_at))
      on conflict (workspace_id, entity_type, entity_id) do nothing;
      get diagnostics v_inserted = row_count;
      v_generated := v_generated + v_inserted;
    end loop;
  end loop;
  return v_generated;
end;
$$;
revoke all on function private.aitask_generate_approval_wait_reminders(text, timestamptz) from public, anon, authenticated;
grant execute on function private.aitask_generate_approval_wait_reminders(text, timestamptz) to service_role;

