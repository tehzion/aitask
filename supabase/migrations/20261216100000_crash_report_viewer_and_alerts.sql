-- System gap follow-ups (16 Dec 2026).
--
-- 1. Crash reports (20261215100000) were stored but nobody could see them
--    without querying the database. Super admins can now list and dismiss
--    them from Settings.
-- 2. Each morning, super admins get one notification when new crash reports
--    arrived in the last day.
-- 3. The scheduled-job history (cron.job_run_details) was never cleared. Runs
--    older than 30 days are now deleted daily.

-- 1.
create or replace function public.aitask_list_client_errors(p_workspace_id text, p_limit integer default 200)
returns table (
  id bigint,
  kind text,
  message text,
  stack text,
  route text,
  app_version text,
  user_agent text,
  occurrences integer,
  first_seen_at timestamptz,
  last_seen_at timestamptz,
  member_name text,
  member_role text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.aitask_is_super_admin(p_workspace_id) then
    raise exception using errcode = '42501', message = 'Only super admins can view crash reports.';
  end if;
  return query
  select error.id, error.kind, error.message, error.stack, error.route, error.app_version, error.user_agent,
    error.occurrences, error.first_seen_at, error.last_seen_at,
    (select member.name from public.aitask_members member
      where member.workspace_id = error.workspace_id and member.auth_user_id = error.auth_user_id
      limit 1),
    error.member_role
  from private.aitask_client_errors error
  where error.workspace_id = p_workspace_id
  order by error.last_seen_at desc
  limit least(greatest(coalesce(p_limit, 200), 1), 500);
end;
$$;
revoke all on function public.aitask_list_client_errors(text, integer) from public, anon;
grant execute on function public.aitask_list_client_errors(text, integer) to authenticated;

create or replace function public.aitask_dismiss_client_errors(p_workspace_id text, p_ids bigint[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if not private.aitask_is_super_admin(p_workspace_id) then
    raise exception using errcode = '42501', message = 'Only super admins can dismiss crash reports.';
  end if;
  delete from private.aitask_client_errors
  where workspace_id = p_workspace_id and id = any(coalesce(p_ids, '{}'::bigint[]));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.aitask_dismiss_client_errors(text, bigint[]) from public, anon;
grant execute on function public.aitask_dismiss_client_errors(text, bigint[]) to authenticated;

-- 2.
create or replace function private.aitask_notify_new_client_errors(p_since interval default interval '1 day')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace record;
  v_recipient text;
  v_notification_id text;
  v_now text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_sent integer := 0;
  v_server_notification text := current_setting('aitask.server_notification', true);
begin
  perform set_config('aitask.server_notification', 'true', true);
  for v_workspace in
    select error.workspace_id, count(*) as new_errors, sum(error.occurrences) as occurrences
    from private.aitask_client_errors error
    where error.first_seen_at > now() - p_since
    group by error.workspace_id
  loop
    for v_recipient in
      select member.id from public.aitask_members member
      where member.workspace_id = v_workspace.workspace_id and member.is_super_admin
    loop
      v_notification_id := 'N-crash-reports-' || v_recipient || '-' || to_char(now() at time zone 'utc', 'YYYYMMDD');
      insert into public.aitask_entities(workspace_id, entity_type, entity_id, data)
      values (v_workspace.workspace_id, 'notification', v_notification_id, jsonb_build_object(
        'id', v_notification_id,
        'targetUserId', v_recipient,
        'title', 'New Crash Reports',
        'message', v_workspace.new_errors || ' new crash report' || case when v_workspace.new_errors = 1 then '' else 's' end
          || ' in the last day (' || v_workspace.occurrences || ' time' || case when v_workspace.occurrences = 1 then '' else 's' end
          || ' in all). Open Settings to see them.',
        'route', jsonb_build_object('page', 'settings', 'entityId', 'crash-reports'),
        'iconType', 'alert',
        'category', 'system',
        'importance', 'action',
        'isRead', false,
        'readByUserIds', '[]'::jsonb,
        'createdAt', v_now))
      on conflict (workspace_id, entity_type, entity_id) do nothing;
      if found then
        v_sent := v_sent + 1;
      end if;
    end loop;
    update public.aitask_workspaces set version = version + 1, updated_at = now() where id = v_workspace.workspace_id;
  end loop;
  perform set_config('aitask.server_notification', coalesce(v_server_notification, ''), true);
  return v_sent;
end;
$$;
revoke all on function private.aitask_notify_new_client_errors(interval) from public, anon, authenticated;

-- 3.
create or replace function private.aitask_cleanup_cron_history(p_keep interval default interval '30 days')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from cron.job_run_details where coalesce(end_time, start_time) < now() - p_keep;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.aitask_cleanup_cron_history(interval) from public, anon, authenticated;

-- Daily at 08:15 Malaysia time (00:15 UTC) and 03:53 (19:53 UTC).
select cron.schedule('aitask-crash-report-alert', '15 0 * * *',
  $$select private.aitask_notify_new_client_errors();$$)
where not exists (select 1 from cron.job where jobname = 'aitask-crash-report-alert');
select cron.schedule('aitask-cron-history-cleanup', '53 19 * * *',
  $$select private.aitask_cleanup_cron_history();$$)
where not exists (select 1 from cron.job where jobname = 'aitask-cron-history-cleanup');
