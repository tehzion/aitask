-- Open a month as soon as a late next-month plan is scheduled (2026-12-04).
--
-- Months start only from a scheduled next-month plan
-- (20261203120000_manual_next_month_plans.sql), and the daily job that opens
-- them runs at 00:05 Malaysia time. A plan scheduled on or after the day its
-- month should start therefore waited until the following night, while the app
-- already said it was scheduled. Now scheduling such a plan opens its month
-- when the save commits.
--
-- The trigger is deferred to commit, so the save command has already returned
-- and recorded its own workspace version; opening the month bumps the version
-- again and every open app reloads it. It runs the same function as the daily
-- job, in the same context (no signed-in member, no command type), so the
-- per-member guards behave exactly as they do at night. A failure never undoes
-- the save: it is logged and the daily job opens the month as before.
create or replace function private.aitask_open_month_for_scheduled_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_sub text := current_setting('request.jwt.claim.sub', true);
  v_claims text := current_setting('request.jwt.claims', true);
  v_command text := current_setting('aitask.command_type', true);
begin
  -- Only a plan scheduled for today or earlier, and still waiting.
  if new.data ->> 'status' is distinct from 'Draft'
    or new.data ->> 'revisionScheduleStatus' is distinct from 'scheduled'
    or coalesce(new.data ->> 'effectiveFromCycleStart', '') !~ '^\d{4}-\d{2}-\d{2}$'
    or (new.data ->> 'effectiveFromCycleStart')::date > v_today then
    return null;
  end if;
  if not exists (
    select 1 from public.aitask_entities current_row
    where current_row.workspace_id = new.workspace_id
      and current_row.entity_type = 'client_plan'
      and current_row.entity_id = new.entity_id
      and current_row.data ->> 'status' = 'Draft'
      and current_row.data ->> 'revisionScheduleStatus' = 'scheduled'
  ) then
    return null;
  end if;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('aitask.command_type', '', true);
  begin
    perform private.aitask_generate_due_service_cycles(new.workspace_id, v_today);
  exception when others then
    raise warning 'Opening the month for scheduled plan % failed: %', new.entity_id, sqlerrm;
  end;
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  perform set_config('aitask.command_type', coalesce(v_command, ''), true);
  return null;
end;
$$;

revoke all on function private.aitask_open_month_for_scheduled_plan() from public, anon, authenticated, service_role;

drop trigger if exists aitask_open_month_for_scheduled_plan on public.aitask_entities;
create constraint trigger aitask_open_month_for_scheduled_plan
  after insert or update on public.aitask_entities
  deferrable initially deferred
  for each row
  when (
    new.entity_type = 'client_plan'
    and new.data ->> 'status' = 'Draft'
    and new.data ->> 'revisionScheduleStatus' = 'scheduled'
  )
  execute function private.aitask_open_month_for_scheduled_plan();
