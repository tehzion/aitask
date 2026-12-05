-- Keep internal review rounds inside the team.
--
-- A PM or reviewer who sends work back to the assignee writes a note for the
-- assignee ("Revision requested: ...") and adds a revision round. Neither is
-- the client's: the client portal must not show the note, and the round must
-- not count as one of the client's revisions or use up the project's included
-- revisions.
--
-- 1. Task comments: the portal drops comments marked visibility = 'internal'
--    and older revision notes saved before that flag existed, except comments
--    the client wrote itself.
-- 2. revisionCount: the portal reports the client's own rounds, the number of
--    "changes requested" decisions (Rejected approvals) on the task.

do $migration$
declare
  definition text := pg_get_functiondef('public.aitask_read_client_portal(text)'::regprocedure);
  comment_anchor text := $sql$where comment.workspace_id=p_workspace_id and comment.entity_type='comment' and comment.parent_id is not null$sql$;
  comment_replacement text := $sql$where comment.workspace_id=p_workspace_id and comment.entity_type='comment' and comment.parent_id is not null
      and (comment.data->>'userId'=v_member.id
        or (coalesce(comment.data->>'visibility','')<>'internal'
          and not starts_with(coalesce(comment.data->>'text',''),'Revision requested: ')))$sql$;
  return_anchor text := $sql$  return jsonb_build_object('workspaceId',p_workspace_id,$sql$;
  return_replacement text := $sql$  select coalesce(jsonb_agg(visible_task.value||jsonb_build_object('revisionCount',(
      select count(*) from jsonb_array_elements(v_task_approvals) decision
      where decision->>'taskId'=visible_task.value->>'id' and decision->>'status'='Rejected'
    )) order by visible_task.ordinality),'[]') into v_tasks
    from jsonb_array_elements(v_tasks) with ordinality as visible_task(value, ordinality);
  return jsonb_build_object('workspaceId',p_workspace_id,$sql$;
begin
  if (length(definition) - length(replace(definition, comment_anchor, ''))) / length(comment_anchor) <> 1 then
    raise exception 'Expected one client portal task comment filter';
  end if;
  if (length(definition) - length(replace(definition, return_anchor, ''))) / length(return_anchor) <> 1 then
    raise exception 'Expected one client portal result';
  end if;
  if position('into v_task_approvals' in definition) = 0
    or position('into v_task_approvals' in definition) > position(return_anchor in definition) then
    raise exception 'Expected client portal approvals before the result';
  end if;
  execute replace(replace(definition, comment_anchor, comment_replacement), return_anchor, return_replacement);
end;
$migration$;
