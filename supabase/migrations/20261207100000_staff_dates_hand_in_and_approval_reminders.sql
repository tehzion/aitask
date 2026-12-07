-- Staff delivery rules agreed on 7 Dec 2026:
--   1. Staff cannot change a task's start or due date; PMs and HODs do.
--   2. On time means handed in for review by the end of the due day, so the
--      hand-in time is kept after the task is approved and completed.
--   3. Staff are no longer reminded of deadlines for work they already handed in.
--   4. A PM is reminded when work has waited more than 24 hours for their decision.

-- 1. Staff cannot move dates.
create or replace function private.aitask_guard_staff_task_dates()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- aitask_member_role reports HODs as Staff, so read the member's own role.
  -- Legacy HODs are stored as Staff with the built-in HOD role (see aitask_is_hod).
  if exists (
    select 1 from public.aitask_members member
    where member.workspace_id = new.workspace_id
      and member.auth_user_id = (select auth.uid())
      and member.role = 'Staff'
      and coalesce(member.custom_role_id, '') <> 'builtin-hod'
      and not coalesce(member.is_super_admin, false)
  ) and (
    coalesce(old.data ->> 'dueDate', '') is distinct from coalesce(new.data ->> 'dueDate', '')
    or coalesce(old.data ->> 'startDate', '') is distinct from coalesce(new.data ->> 'startDate', '')
  ) then
    raise check_violation using message = 'Only a Project Manager or HOD can change task dates.';
  end if;
  return new;
end;
$$;
revoke all on function private.aitask_guard_staff_task_dates() from public, anon, authenticated, service_role;

drop trigger if exists aitask_01_guard_staff_task_dates on public.aitask_entities;
create trigger aitask_01_guard_staff_task_dates
  before update of data on public.aitask_entities
  for each row
  when (old.entity_type = 'task' and new.entity_type = 'task')
  execute function private.aitask_guard_staff_task_dates();

-- 2 and 3. Keep the hand-in time; leave the assignee out of reminders for handed-in work.
do $migration$
declare
  definition text;
  anchor text;
  replacement text;
begin
  -- The server stamps workState. handedInAt is set on every hand-in and kept
  -- through approval and completion. Work that was already waiting when this
  -- shipped keeps its existing request time when it leaves review.
  definition := pg_get_functiondef('private.aitask_guard_task_workflow()'::regprocedure);
  anchor := $sql$v_state := v_state || jsonb_build_object('reviewRequestedBy', v_actor, 'reviewRequestedAt', v_now);
    else v_state := v_state - 'reviewRequestedBy' - 'reviewRequestedAt'; end if;$sql$;
  replacement := $sql$v_state := v_state || jsonb_build_object('reviewRequestedBy', v_actor, 'reviewRequestedAt', v_now, 'handedInAt', v_now);
    else
      if v_old ->> 'status' = 'Waiting Approval' and nullif(v_state ->> 'handedInAt', '') is null and nullif(v_state ->> 'reviewRequestedAt', '') is not null then
        v_state := v_state || jsonb_build_object('handedInAt', v_state ->> 'reviewRequestedAt');
      end if;
      v_state := v_state - 'reviewRequestedBy' - 'reviewRequestedAt';
    end if;$sql$;
  if (length(definition) - length(replace(definition, anchor, ''))) / length(anchor) <> 1 then
    raise exception 'Expected one review stamp in the task workflow guard';
  end if;
  execute replace(definition, anchor, replacement);

  definition := pg_get_functiondef('private.aitask_generate_due_task_reminders(text,timestamptz)'::regprocedure);
  anchor := $sql$or member.id = v_assignee$sql$;
  replacement := $sql$or (member.id = v_assignee
            and coalesce(v_task.data ->> 'status', '') not in ('Waiting Approval', 'Approved'))$sql$;
  if (length(definition) - length(replace(definition, anchor, ''))) / length(anchor) <> 1 then
    raise exception 'Expected one assignee clause in the due reminder recipient query';
  end if;
  execute replace(definition, anchor, replacement);

  definition := pg_get_functiondef('private.aitask_generate_overdue_task_notices(text,timestamptz)'::regprocedure);
  anchor := $sql$where not recipient.is_boss$sql$;
  replacement := $sql$where not recipient.is_boss
        and not (
          recipient.member_id = nullif(btrim(v_task.data ->> 'assignedTo'), '')
          and coalesce(v_task.data ->> 'status', '') in ('Waiting Approval', 'Approved')
        )$sql$;
  if (length(definition) - length(replace(definition, anchor, ''))) / length(anchor) <> 1 then
    raise exception 'Expected one recipient filter in the overdue notice query';
  end if;
  execute replace(definition, anchor, replacement);
end;
$migration$;

-- 4. Remind the owning PM when work has waited more than 24 hours for them.
-- Runs hourly but only messages between 09:00 and 17:59 in the workspace's
-- timezone, and at most once per task for each further day it waits.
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
        || '-d' || v_days || '-' || v_recipient.member_id;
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

create or replace function private.aitask_generate_all_approval_wait_reminders(p_now timestamptz default now())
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
    v_total := v_total + private.aitask_generate_approval_wait_reminders(v_workspace.id, p_now);
  end loop;
  return v_total;
end;
$$;
revoke all on function private.aitask_generate_all_approval_wait_reminders(timestamptz) from public, anon, authenticated;
grant execute on function private.aitask_generate_all_approval_wait_reminders(timestamptz) to service_role;

select cron.schedule(
  'aitask-approval-wait-reminders',
  '7 * * * *',
  $$select private.aitask_generate_all_approval_wait_reminders();$$
)
where not exists (select 1 from cron.job where jobname = 'aitask-approval-wait-reminders');
