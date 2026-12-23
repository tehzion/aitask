-- Two fixes found in the 22 Dec 2026 review.
--
-- 1. A Project Manager could not delete a task that holds another person's
--    comment: the app asked to delete each comment, and a member may delete
--    only their own, so the whole save was refused. Authorizing the task
--    deletion is enough; its comments and decisions go with it, the same way
--    its notifications already do. Deleting one comment on its own still needs
--    to be its author. Every removed row stays in aitask_entity_history.
create or replace function private.aitask_cleanup_deleted_task_notifications()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.aitask_entities notice
  where notice.workspace_id = old.workspace_id
    and notice.entity_type = 'notification'
    and notice.data -> 'route' ->> 'page' = 'tasks'
    and notice.data -> 'route' ->> 'entityId' = old.entity_id
    -- Retain the deletion notice, including PM/Boss notices inserted before
    -- the task DELETE in the same command.
    and coalesce(notice.data ->> 'title', '') <> 'Task Deleted';
  delete from public.aitask_entities child
  where child.workspace_id = old.workspace_id
    and child.entity_type in ('comment', 'approval')
    and child.parent_id = old.entity_id;
  return old;
end;
$$;
revoke all on function private.aitask_cleanup_deleted_task_notifications()
  from public, anon, authenticated, service_role;

-- 2. Short videos can be uploaded for review. The bucket stays private and its
--    100 MB limit and access rules are unchanged.
update storage.buckets
set allowed_mime_types = array[
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime'
]::text[]
where id = 'client-service-files';
