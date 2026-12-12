-- Reload only what changed (client feedback, 12 Dec 2026: every action waits
-- on a long reload). Every save bumps the workspace version, and each open
-- app then re-read the whole workspace: sixteen record types, four of which
-- run the full row-visibility check (about 0.6 s each on the live database).
--
-- This lists the records changed since a moment, from the entity history
-- every write already records, so the app can re-read just those. It answers
-- "full" when a change may alter who can see what (a new, deleted or
-- reassigned task; any project, company, role or member change), when too
-- much changed, or when the moment is too old; the app then reloads it all.
--
-- It returns record types and ids only, never their contents: the app reads
-- the records themselves through the usual row-level security.

create or replace function public.aitask_entity_changes(p_workspace_id text, p_since timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_count integer;
  v_full boolean;
  v_changes jsonb;
begin
  if private.aitask_member_id(p_workspace_id) is null
    or private.aitask_member_role(p_workspace_id) is not distinct from 'Client' then
    raise insufficient_privilege using message = 'Only team members can read workspace changes.';
  end if;
  if p_since is null or p_since < v_now - interval '1 day' or p_since > v_now + interval '5 minutes' then
    return jsonb_build_object('asOf', v_now, 'full', true);
  end if;

  select
    count(*),
    coalesce(bool_or(
      history.entity_type in ('project', 'client', 'custom_role', 'member')
      or (history.entity_type = 'task' and (
        history.action in ('insert', 'delete')
        or history.changed_fields && array[
          'assignedTo', 'secondaryAssigneeId', 'responsibleHodId', 'assignmentState',
          'projectId', 'clientId', 'clientName', 'department', 'createdBy', 'assignedBy', 'visibility'
        ]::text[]
      ))
    ), false),
    coalesce(jsonb_agg(distinct jsonb_build_object('type', history.entity_type, 'id', history.entity_id))
      filter (where history.entity_type <> 'notification'), '[]'::jsonb)
  into v_count, v_full, v_changes
  from public.aitask_entity_history history
  where history.workspace_id = p_workspace_id
    and history.occurred_at > p_since;

  if v_full or v_count > 300 then
    return jsonb_build_object('asOf', v_now, 'full', true);
  end if;
  return jsonb_build_object('asOf', v_now, 'full', false, 'changes', v_changes);
end;
$$;

revoke all on function public.aitask_entity_changes(text, timestamptz) from public, anon;
grant execute on function public.aitask_entity_changes(text, timestamptz) to authenticated;
