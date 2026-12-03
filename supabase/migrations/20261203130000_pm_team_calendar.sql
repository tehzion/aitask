-- Team calendar for Project Managers (requested by the agency on 2026-12-03).
--
-- A PM's calendar also shows the tasks of the other PMs (for example the
-- operations manager), read-only. Only the fields the calendar draws are
-- returned: no description, files, notes, comments or approvals, and nothing
-- about projects or service plans. Row-level security on aitask_entities is
-- unchanged, so every other page keeps its current portfolio scope.
--
-- "Another PM's task" = a task created by, assigned by, or assigned to
-- (including as second assignee) a Project Manager other than the caller.
-- Super-admin accounts are left out, so the owner's own tasks are not shared.
-- Cancelled tasks are left out.
create or replace function public.aitask_read_pm_team_calendar(
  p_workspace_id text,
  p_from date,
  p_to date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member_id text := private.aitask_member_id(p_workspace_id);
begin
  if v_member_id is null or private.aitask_member_role(p_workspace_id) is distinct from 'Project Manager' then
    raise exception using errcode = '42501', message = 'Only project managers can see the team calendar.';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 120 then
    raise exception using errcode = '22023', message = 'Choose a calendar range of up to 120 days.';
  end if;

  return coalesce((
    select jsonb_agg(item.row order by item.start_date, item.task_id)
    from (
      select
        task.entity_id as task_id,
        left(task.data ->> 'startDate', 10)::date as start_date,
        jsonb_build_object(
          'id', task.entity_id,
          'title', coalesce(task.data ->> 'title', ''),
          'startDate', task.data ->> 'startDate',
          'dueDate', coalesce(task.data ->> 'dueDate', ''),
          'status', coalesce(task.data ->> 'status', 'Pending'),
          'isCompleted', coalesce((task.data ->> 'isCompleted')::boolean, false),
          'assignedTo', coalesce(task.data ->> 'assignedTo', ''),
          'secondaryAssigneeId', task.data ->> 'secondaryAssigneeId',
          'department', coalesce(task.data ->> 'department', ''),
          'clientId', task.data ->> 'clientId',
          'clientName', coalesce(task.data ->> 'clientName', ''),
          'ownerPmId', owner.id
        ) as row
      from public.aitask_entities task
      join lateral (
        select member.id
        from public.aitask_members member
        where member.workspace_id = task.workspace_id
          and member.role = 'Project Manager'
          and not coalesce(member.is_super_admin, false)
          and member.id <> v_member_id
          and member.id in (task.created_by, task.data ->> 'assignedBy', task.data ->> 'assignedTo', task.data ->> 'secondaryAssigneeId')
        order by member.id
        limit 1
      ) owner on true
      where task.workspace_id = p_workspace_id
        and task.entity_type = 'task'
        and coalesce(task.data ->> 'status', '') <> 'Cancelled'
        and coalesce(task.data ->> 'startDate', '') ~ '^\d{4}-\d{2}-\d{2}'
        and left(task.data ->> 'startDate', 10)::date <= p_to
        and coalesce(
          case when coalesce(task.data ->> 'dueDate', '') ~ '^\d{4}-\d{2}-\d{2}' then left(task.data ->> 'dueDate', 10)::date end,
          left(task.data ->> 'startDate', 10)::date
        ) >= p_from
      limit 2000
    ) item
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.aitask_read_pm_team_calendar(text, date, date) from public, anon, authenticated, service_role;
grant execute on function public.aitask_read_pm_team_calendar(text, date, date) to authenticated;
