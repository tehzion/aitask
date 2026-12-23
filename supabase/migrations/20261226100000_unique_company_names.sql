-- Two companies with one name lock their client out of the portal, because a
-- client account points at its company by name. A Project Manager could create
-- that situation without a warning when the other company was outside their
-- portfolio. Refuse a new company, or a rename, that repeats a name in the
-- workspace. Companies that already share a name keep working: they are checked
-- only when their name changes.

create or replace function private.aitask_guard_unique_company_name()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_key text := lower(btrim(regexp_replace(coalesce(new.data ->> 'clientName', ''), '\s+', ' ', 'g')));
begin
  -- Database maintenance is not restricted, as in the other company rules.
  if (select auth.uid()) is null or v_key = '' then return new; end if;
  if tg_op = 'UPDATE'
    and v_key = lower(btrim(regexp_replace(coalesce(old.data ->> 'clientName', ''), '\s+', ' ', 'g'))) then
    return new;
  end if;

  -- Two people adding the same name at the same moment must not both pass.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('aitask-company-name:' || new.workspace_id || ':' || v_key, 0));

  if exists (
    select 1 from public.aitask_entities other
    where other.workspace_id = new.workspace_id
      and other.entity_type = 'client'
      and other.entity_id <> new.entity_id
      and lower(btrim(regexp_replace(coalesce(other.data ->> 'clientName', ''), '\s+', ' ', 'g'))) = v_key
  ) then
    raise check_violation using message = 'Another company already uses that name.';
  end if;
  return new;
end;
$function$;

revoke all on function private.aitask_guard_unique_company_name() from public, anon, authenticated;

drop trigger if exists aitask_guard_unique_company_name on public.aitask_entities;
create trigger aitask_guard_unique_company_name
  before insert or update on public.aitask_entities
  for each row when (new.entity_type = 'client')
  execute function private.aitask_guard_unique_company_name();
