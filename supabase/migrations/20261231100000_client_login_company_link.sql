-- A client login points at its company by name. When a Project Manager renamed
-- the company, the login kept the old name (only Boss Koo may write member
-- rows), so the client was locked out of the portal.
--
-- Store the company's id on the login. The link is worked out here, never taken
-- from the app, and the login's company name now follows the linked company.
-- Reading still goes by name, so who can see what does not change.
alter table public.aitask_members add column client_id text;
comment on column public.aitask_members.client_id is
  'Company of a client login. Set by the database from client_name; kept through a company rename.';
create index aitask_members_client_id_idx on public.aitask_members (workspace_id, client_id) where client_id is not null;

-- The one company with this name, or null when none or several have it. During a
-- save that renames a company, the new name already means that company.
create or replace function private.aitask_company_id_for_name(p_workspace_id text, p_name text)
returns text
language sql
stable security definer
set search_path to ''
as $function$
  with wanted as (
    select lower(btrim(coalesce(p_name, ''))) as key,
      coalesce(nullif(current_setting('aitask.client_renames', true), ''), '{}')::jsonb as renames
  )
  select case when count(*) = 1 then min(client.entity_id) end
  from wanted
  join public.aitask_entities client
    on client.workspace_id = p_workspace_id
   and client.entity_type = 'client'
   and client.client_key in (wanted.key, wanted.renames ->> wanted.key)
  where wanted.key <> '';
$function$;
revoke all on function private.aitask_company_id_for_name(text, text) from public, anon, authenticated;

create or replace function private.aitask_link_client_login()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.role <> 'Client' then
    new.client_id := null;
  elsif tg_op = 'UPDATE' and old.client_id is not null and old.role = 'Client'
    and (lower(btrim(coalesce(new.client_name, ''))) = lower(btrim(coalesce(old.client_name, '')))
      or current_setting('aitask.client_name_sync', true) = 'true') then
    new.client_id := old.client_id;
  else
    new.client_id := private.aitask_company_id_for_name(new.workspace_id, new.client_name);
  end if;
  return new;
end;
$function$;
revoke all on function private.aitask_link_client_login() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.aitask_guard_member_security()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor_member_id text;
  v_workspace_id text;
begin
  if (select auth.uid()) is null then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  -- The company was renamed and its client logins take the new name (see
  -- aitask_follow_company_name). Nothing else about the member may change.
  if tg_op = 'UPDATE' and current_setting('aitask.client_name_sync', true) = 'true'
    and to_jsonb(new) - array['client_name', 'client_id', 'version', 'updated_at']
      = to_jsonb(old) - array['client_name', 'client_id', 'version', 'updated_at'] then
    return new;
  end if;

  v_workspace_id := case when tg_op = 'DELETE' then old.workspace_id else new.workspace_id end;
  if private.aitask_is_super_admin(v_workspace_id) then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    raise check_violation using message = 'Only Boss Koo can create members.';
  end if;
  if tg_op = 'DELETE' then
    raise check_violation using message = 'Only Boss Koo can delete members.';
  end if;

  v_actor_member_id := private.aitask_member_id(old.workspace_id);
  if v_actor_member_id is null or v_actor_member_id <> old.id then
    raise check_violation using message = 'Only Boss Koo can manage another member.';
  end if;

  if new.id is distinct from old.id
    or new.workspace_id is distinct from old.workspace_id
    or new.auth_user_id is distinct from old.auth_user_id
    or new.role is distinct from old.role
    or new.department is distinct from old.department
    or new.departments is distinct from old.departments
    or new.client_name is distinct from old.client_name
    or new.is_super_admin is distinct from old.is_super_admin
    or new.custom_role_id is distinct from old.custom_role_id
    or new.custom_role_name is distinct from old.custom_role_name
    or new.permissions is distinct from old.permissions
    or (new.must_reset_password and not old.must_reset_password) then
    raise check_violation using message = 'Member security fields require administrator access.';
  end if;

  return new;
end;
$function$;

create or replace function private.aitask_follow_company_name()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if tg_op = 'UPDATE' and new.data ->> 'clientName' is not distinct from old.data ->> 'clientName' then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    perform set_config('aitask.client_name_sync', 'true', true);
    update public.aitask_members member
    set client_name = new.data ->> 'clientName'
    where member.workspace_id = new.workspace_id
      and member.role = 'Client'
      and member.client_id = new.entity_id
      and member.client_name is distinct from new.data ->> 'clientName';
    perform set_config('aitask.client_name_sync', '', true);
  end if;
  -- Logins that were waiting for a company with this name.
  if private.aitask_company_id_for_name(new.workspace_id, new.data ->> 'clientName') = new.entity_id then
    perform set_config('aitask.client_name_sync', 'true', true);
    update public.aitask_members member
    set client_id = new.entity_id
    where member.workspace_id = new.workspace_id
      and member.role = 'Client'
      and lower(btrim(coalesce(member.client_name, ''))) = new.client_key
      and (member.client_id is null or not exists (
        select 1 from public.aitask_entities linked
        where linked.workspace_id = member.workspace_id and linked.entity_type = 'client' and linked.entity_id = member.client_id
      ));
    perform set_config('aitask.client_name_sync', '', true);
  end if;
  return null;
end;
$function$;
revoke all on function private.aitask_follow_company_name() from public, anon, authenticated;

-- Link the logins that match exactly one company. The others keep working (or
-- not working) exactly as before.
update public.aitask_members member
set client_id = private.aitask_company_id_for_name(member.workspace_id, member.client_name)
where member.role = 'Client'
  and private.aitask_company_id_for_name(member.workspace_id, member.client_name) is not null;

create trigger aitask_link_client_login
  before insert or update on public.aitask_members
  for each row execute function private.aitask_link_client_login();
create trigger aitask_follow_company_name
  after insert or update of data on public.aitask_entities
  for each row when (new.entity_type = 'client')
  execute function private.aitask_follow_company_name();
