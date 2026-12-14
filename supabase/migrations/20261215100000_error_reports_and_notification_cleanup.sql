-- System audit follow-ups (15 Dec 2026).
--
-- 1. Client error reports. A crash on someone's screen was shown to them and
--    recorded nowhere. Signed-in members now report it to a private table
--    (not exposed through the API), read in the Supabase dashboard. Reports
--    are capped per person per hour, repeats are counted instead of stored
--    again, and they are kept for 90 days.
-- 2. Notification cleanup. Notifications were never cleared (2,180 records,
--    two-thirds of the workspace, 98% unread). They are now deleted once
--    they are 60 days old.

-- 1.
create table if not exists private.aitask_client_errors (
  id bigint generated always as identity primary key,
  workspace_id text not null,
  auth_user_id uuid not null,
  member_role text,
  kind text not null check (kind in ('render', 'error', 'rejection')),
  message text not null check (char_length(message) <= 1000),
  stack text not null default '' check (char_length(stack) <= 4000),
  route text not null default '' check (char_length(route) <= 300),
  app_version text not null default '' check (char_length(app_version) <= 100),
  user_agent text not null default '' check (char_length(user_agent) <= 300),
  occurrences integer not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
alter table private.aitask_client_errors enable row level security;
revoke all on private.aitask_client_errors from public, anon, authenticated;
create index if not exists aitask_client_errors_recent_idx
  on private.aitask_client_errors(auth_user_id, last_seen_at desc);
create index if not exists aitask_client_errors_seen_idx
  on private.aitask_client_errors(last_seen_at);

create or replace function public.aitask_report_client_error(
  p_workspace_id text,
  p_kind text,
  p_message text,
  p_stack text default '',
  p_route text default '',
  p_app_version text default '',
  p_user_agent text default ''
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_message text := left(coalesce(p_message, ''), 1000);
  v_route text := left(split_part(split_part(coalesce(p_route, ''), '?', 1), '#', 1), 300);
  v_existing bigint;
begin
  if v_uid is null or p_kind not in ('render', 'error', 'rejection') or v_message = '' then
    return false;
  end if;
  select role into v_role from public.aitask_members
  where workspace_id = p_workspace_id and auth_user_id = v_uid
  limit 1;
  if not found then
    return false;
  end if;

  -- The same error on the same page within a day is counted, not stored again.
  select id into v_existing from private.aitask_client_errors
  where auth_user_id = v_uid and workspace_id = p_workspace_id and kind = p_kind
    and message = v_message and route = v_route
    and last_seen_at > now() - interval '1 day'
  order by last_seen_at desc
  limit 1;
  if v_existing is not null then
    update private.aitask_client_errors
    set occurrences = occurrences + 1, last_seen_at = now()
    where id = v_existing;
    return true;
  end if;

  -- At most 30 different errors per person per hour.
  if (select count(*) from private.aitask_client_errors
      where auth_user_id = v_uid and first_seen_at > now() - interval '1 hour') >= 30 then
    return false;
  end if;

  insert into private.aitask_client_errors(
    workspace_id, auth_user_id, member_role, kind, message, stack, route, app_version, user_agent
  ) values (
    p_workspace_id, v_uid, v_role, p_kind, v_message,
    left(coalesce(p_stack, ''), 4000), v_route,
    left(coalesce(p_app_version, ''), 100), left(coalesce(p_user_agent, ''), 300)
  );
  return true;
end;
$$;

revoke all on function public.aitask_report_client_error(text, text, text, text, text, text, text) from public, anon;
grant execute on function public.aitask_report_client_error(text, text, text, text, text, text, text) to authenticated;

-- 2.
create or replace function private.aitask_cleanup_old_notifications(p_keep interval default interval '60 days')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.aitask_entities
  where entity_type = 'notification'
    and coalesce(
      case when coalesce(data ->> 'createdAt', '') ~ '^\d{4}-\d{2}-\d{2}' then (data ->> 'createdAt')::timestamptz end,
      updated_at
    ) < now() - p_keep;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.aitask_cleanup_old_notifications(interval) from public, anon, authenticated;

-- Daily, at 03:41 and 03:47 Malaysia time (19:41 / 19:47 UTC).
select cron.schedule('aitask-notification-cleanup', '41 19 * * *',
  $$select private.aitask_cleanup_old_notifications();$$)
where not exists (select 1 from cron.job where jobname = 'aitask-notification-cleanup');
select cron.schedule('aitask-client-error-cleanup', '47 19 * * *',
  $$delete from private.aitask_client_errors where last_seen_at < now() - interval '90 days';$$)
where not exists (select 1 from cron.job where jobname = 'aitask-client-error-cleanup');
