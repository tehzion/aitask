-- Say which app version, which action and which save an event came from.
-- A save keeps its id through every retry, so count failures per save with
-- count(distinct save_id). Still no record ids, names, message text or data.
alter table public.aitask_client_events
  add column app_version text check (app_version ~ '^[A-Za-z0-9_.+-]{1,60}$'),
  add column command_type text check (length(command_type) <= 60 and command_type ~ '^[a-z_]+(\.[a-z_]+){0,3}$'),
  add column save_id uuid,
  add constraint aitask_client_events_save_details check (
    event_type = 'save_failure' or (command_type is null and save_id is null)
  );
grant insert (app_version, command_type, save_id) on public.aitask_client_events to authenticated;

-- Keep 90 days, like crash reports. Daily at 03:53 Malaysia time (19:53 UTC).
create index aitask_client_events_created_at_idx on public.aitask_client_events (created_at);
select cron.schedule('aitask-client-event-cleanup', '53 19 * * *',
  $$delete from public.aitask_client_events where created_at < now() - interval '90 days';$$)
where not exists (select 1 from cron.job where jobname = 'aitask-client-event-cleanup');
