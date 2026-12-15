-- A deleted next-month plan no longer blocks writing a new one (release
-- recheck, 15 Dec 2026).
--
-- Deleting next month's plan marks it planDeletedAt and hides it, but it keeps
-- status 'Draft'. The one-pending-next-month-plan rule (20261021110000) still
-- counted it, so after a delete the app offered "Create next revision" and the
-- database refused it with "A next-month plan already exists for this service
-- plan." Seen in production on 15 Dec 2026 (five refusals in one minute; the
-- person worked around it by deleting and restarting the running plan).
--
-- Both the unique index and its friendly trigger now count only next-month
-- plans that have not been deleted.

drop index if exists public.aitask_pending_plan_revision_source_uidx;
create unique index aitask_pending_plan_revision_source_uidx
  on public.aitask_entities (workspace_id, (data ->> 'supersedesPlanId'))
  where entity_type = 'client_plan'
    and data ->> 'status' = 'Draft'
    and coalesce(data ->> 'supersedesPlanId', '') <> ''
    and not (data ? 'planDeletedAt');

create or replace function private.aitask_guard_pending_plan_revision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source_id text := nullif(new.data ->> 'supersedesPlanId', '');
begin
  if new.entity_type <> 'client_plan'
    or new.data ->> 'status' <> 'Draft'
    or v_source_id is null
    or new.data ? 'planDeletedAt' then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(new.workspace_id || ':next-plan:' || v_source_id, 0));
  if exists (
    select 1
    from public.aitask_entities existing
    where existing.workspace_id = new.workspace_id
      and existing.entity_type = 'client_plan'
      and existing.entity_id <> new.entity_id
      and existing.data ->> 'status' = 'Draft'
      and existing.data ->> 'supersedesPlanId' = v_source_id
      and not (existing.data ? 'planDeletedAt')
  ) then
    raise exception using
      errcode = '23505',
      message = 'A next-month plan already exists for this service plan.';
  end if;
  return new;
end;
$$;

revoke all on function private.aitask_guard_pending_plan_revision() from public, anon, authenticated;
