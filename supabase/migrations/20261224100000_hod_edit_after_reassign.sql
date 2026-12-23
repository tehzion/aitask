-- 1. An HOD who reassigned a task and edited it again before the screen
--    reloaded was refused ("FORBIDDEN"). The database stamps assignedAt when the
--    assignee changes, the app still holds the earlier time, and the HOD patch
--    guard read that as an attempt to rewrite it. aitask_guard_entity always
--    restores the stored assignedAt on such an edit, so compare the edit with
--    the stored time, exactly as the HOD handoff branch above it already does.
do $migration$
declare
  definition text := pg_get_functiondef('private.aitask_can_mutate_entity(text,text,text,text,text,jsonb,jsonb)'::regprocedure);
  anchor text := '    if not private.aitask_hod_task_execution_patch_is_valid(p_workspace_id, p_old_data, p_new_data) then';
  replacement text := '    -- assignedAt is server-stamped; a stale copy is restored, not written.
    if not private.aitask_hod_task_execution_patch_is_valid(p_workspace_id, p_old_data,
      (p_new_data - ''assignedAt'')
        || case when p_old_data ? ''assignedAt'' then jsonb_build_object(''assignedAt'', p_old_data -> ''assignedAt'') else ''{}''::jsonb end) then';
begin
  if (length(definition) - length(replace(definition, anchor, ''))) / length(anchor) <> 1 then
    raise exception 'aitask_can_mutate_entity: expected one HOD edit guard to update';
  end if;
  execute replace(definition, anchor, replacement);
end;
$migration$;

-- 2. Let a save_failure event name the rule that refused the save, as an
--    8-character fingerprint of its message ('VALIDATION:task#1a2b3c4d').
--    Look one up with: node scripts/find-refusal.mjs 1a2b3c4d
--    Still no ids, names, message text or data.
alter table public.aitask_client_events drop constraint aitask_client_events_fields;
alter table public.aitask_client_events add constraint aitask_client_events_fields check ((
  (event_type = 'banner_shown' and detail in ('conflict','retry','offline','auth','upgrade','connection','remote_update') and duration_ms is null)
  or (event_type = 'save_failure'
    and detail ~ '^(OFFLINE|CONFLICT|FORBIDDEN|VALIDATION|NOT_FOUND|RETRY_REQUIRED|AUTH_REQUIRED)(:[a-z_]{1,40}(,[a-z_]{1,40}){0,11})?(#[0-9a-f]{8})?$'
    and duration_ms is null)
  or (event_type = 'recovery_duration' and detail is null and duration_ms between 0 and 86400000)
  or (event_type = 'chunk_load_failure' and detail is null and duration_ms is null)
) is true);
