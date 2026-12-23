-- Private client review links (22 Dec 2026).
--
-- A Project Manager sends a company a private link. The client opens it,
-- types the last 6 digits of the phone number saved for the company, and is
-- signed in as a normal, restricted Client member of that company only. All
-- existing Client rules (row security, portal projection, command checks)
-- apply unchanged; there is no second way to read data.
--
-- * Only a SHA-256 hash of the link is stored. The digits alone never sign
--   anyone in: they are only checked together with a valid link.
-- * Five wrong tries lock a link and tell the PM who made it.
-- * Links last 30 days. Cancelling, changing the phone number or deleting the
--   company also ends sessions at once: the member is detached and its login
--   account is deleted, so an old session no longer maps to anyone.

create table private.aitask_client_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.aitask_workspaces(id) on delete cascade,
  client_id text not null,
  task_id text,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  failed_attempts integer not null default 0,
  locked_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz
);
alter table private.aitask_client_links enable row level security;
revoke all on private.aitask_client_links from public, anon, authenticated;
create index aitask_client_links_client_idx on private.aitask_client_links(workspace_id, client_id, created_at desc);
create index aitask_client_links_expiry_idx on private.aitask_client_links(expires_at);

-- The one Client member a company's links sign in as.
create table private.aitask_client_link_access (
  workspace_id text not null references public.aitask_workspaces(id) on delete cascade,
  client_id text not null,
  member_id text not null unique references public.aitask_members(id) on delete cascade,
  access_until timestamptz,
  primary key (workspace_id, client_id)
);
alter table private.aitask_client_link_access enable row level security;
revoke all on private.aitask_client_link_access from public, anon, authenticated;

-- Digits of one saved phone number, with a local leading 0 written as 60
-- (Malaysia). Null when it is not a single usable number.
create or replace function private.aitask_phone_digits(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when number.digits ~ '^[1-9][0-9]{7,14}$' then number.digits end
  from (
    select case
      when raw.digits like '00%' then substr(raw.digits, 3)
      when raw.digits like '0%' then '6' || raw.digits
      else raw.digits
    end as digits
    from (select regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g') as digits) raw
  ) number;
$$;
revoke all on function private.aitask_phone_digits(text) from public, anon, authenticated;

create or replace function private.aitask_can_send_client_link(p_workspace_id text, p_client_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.aitask_is_super_admin(p_workspace_id)
    or (coalesce(private.aitask_member_role(p_workspace_id) = 'Project Manager', false)
      and private.aitask_can_edit_client_id(p_workspace_id, p_client_id));
$$;
revoke all on function private.aitask_can_send_client_link(text, text) from public, anon, authenticated;

-- Member rows may only be changed by a super admin or by the server itself.
-- These changes are the server's own, whoever's action led to them, so they
-- run without the caller's identity, which is put back afterwards.
create or replace function private.aitask_client_link_apply(
  p_workspace_id text,
  p_client_id text,
  p_action text,
  p_client_name text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claims text := current_setting('request.jwt.claims', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
  v_member_id text;
  v_auth_user_id uuid;
begin
  select access.member_id into v_member_id
  from private.aitask_client_link_access access
  where access.workspace_id = p_workspace_id and access.client_id = p_client_id
  for update;
  if not found then return; end if;

  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);

  if p_action = 'rename' then
    update public.aitask_members
    set client_name = p_client_name, name = p_client_name || ' (client link)'
    where id = v_member_id
      and (client_name is distinct from p_client_name or name is distinct from p_client_name || ' (client link)');
  elsif p_action in ('sign_out', 'remove') then
    select member.auth_user_id into v_auth_user_id
    from public.aitask_members member where member.id = v_member_id for update;
    if v_auth_user_id is not null then
      update public.aitask_members set auth_user_id = null where id = v_member_id;
      delete from auth.users
      where id = v_auth_user_id and raw_app_meta_data ? 'aitask_client_link';
    end if;
    update private.aitask_client_link_access set access_until = null where member_id = v_member_id;
    if p_action = 'remove' then
      delete from public.aitask_members where id = v_member_id;
    end if;
  else
    raise exception 'Unknown client link action.';
  end if;

  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
end;
$$;
revoke all on function private.aitask_client_link_apply(text, text, text, text) from public, anon, authenticated;

create or replace function private.aitask_client_link_audit(
  p_workspace_id text, p_actor text, p_action text, p_client_id text, p_metadata jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.aitask_audit_events(workspace_id, actor_member_id, command_id, action, entity_type, entity_id, changed_fields, metadata)
  values (p_workspace_id, p_actor, gen_random_uuid(), p_action, 'client', p_client_id, array['clientLink'], p_metadata);
$$;
revoke all on function private.aitask_client_link_audit(text, text, text, text, jsonb) from public, anon, authenticated;

-- Create a link. The link itself is returned once and never stored.
create or replace function public.aitask_create_client_link(
  p_workspace_id text,
  p_client_id text,
  p_task_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client public.aitask_entities%rowtype;
  v_phone text;
  v_token text;
  v_link private.aitask_client_links%rowtype;
  v_actor text;
begin
  if not private.aitask_can_send_client_link(p_workspace_id, p_client_id) then
    raise exception using errcode = '42501', message = 'Only this company''s Project Manager can send a client link.';
  end if;
  v_actor := private.aitask_member_id(p_workspace_id);

  -- Locked so the phone number cannot change while the link is being made.
  select client.* into v_client from public.aitask_entities client
  where client.workspace_id = p_workspace_id and client.entity_type = 'client' and client.entity_id = p_client_id
  for share;
  if not found then
    raise exception using errcode = '42501', message = 'Only this company''s Project Manager can send a client link.';
  end if;
  v_phone := private.aitask_phone_digits(v_client.data ->> 'phone');
  if v_phone is null then return jsonb_build_object('ok', false, 'reason', 'phone_missing'); end if;
  if (select count(*) from public.aitask_entities other
      where other.workspace_id = p_workspace_id and other.entity_type = 'client'
        and other.client_key = v_client.client_key) <> 1 then
    return jsonb_build_object('ok', false, 'reason', 'duplicate_name');
  end if;
  if p_task_id is not null and not exists (
    select 1 from public.aitask_entities task
    where task.workspace_id = p_workspace_id and task.entity_type = 'task' and task.entity_id = p_task_id
      and task.client_key = v_client.client_key
      and coalesce(task.data ->> 'visibility', 'client-visible') = 'client-visible'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'task_unavailable');
  end if;

  v_token := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  insert into private.aitask_client_links(workspace_id, client_id, task_id, token_hash, created_by)
  values (p_workspace_id, p_client_id, p_task_id,
    encode(extensions.digest(v_token, 'sha256'), 'hex'), v_actor)
  returning * into v_link;

  -- Keep at most 20 usable links per company; the oldest stop working.
  update private.aitask_client_links set revoked_at = now()
  where id in (
    select old.id from private.aitask_client_links old
    where old.workspace_id = p_workspace_id and old.client_id = p_client_id and old.revoked_at is null and old.expires_at > now()
      and old.id <> v_link.id
    order by old.created_at desc, old.id offset 19
  );
  perform private.aitask_client_link_audit(p_workspace_id, v_actor, 'client_link.create', p_client_id,
    jsonb_strip_nulls(jsonb_build_object('linkId', v_link.id, 'taskId', p_task_id)));
  return jsonb_build_object('ok', true, 'linkId', v_link.id, 'token', v_token, 'phone', v_phone, 'expiresAt', v_link.expires_at);
end;
$$;
revoke all on function public.aitask_create_client_link(text, text, text) from public, anon;
grant execute on function public.aitask_create_client_link(text, text, text) to authenticated;

create or replace function public.aitask_client_link_status(p_workspace_id text, p_client_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.aitask_can_send_client_link(p_workspace_id, p_client_id) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  return jsonb_build_object(
    'ok', true,
    'signedIn', exists (
      select 1 from private.aitask_client_link_access access
      join public.aitask_members member on member.id = access.member_id
      where access.workspace_id = p_workspace_id and access.client_id = p_client_id
        and member.auth_user_id is not null and access.access_until > now()),
    'links', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', link.id, 'taskId', link.task_id, 'createdAt', link.created_at, 'expiresAt', link.expires_at,
        'lastUsedAt', link.last_used_at, 'locked', link.locked_at is not null) order by link.created_at desc)
      from private.aitask_client_links link
      where link.workspace_id = p_workspace_id and link.client_id = p_client_id
        and link.revoked_at is null and link.expires_at > now()), '[]'::jsonb));
end;
$$;
revoke all on function public.aitask_client_link_status(text, text) from public, anon;
grant execute on function public.aitask_client_link_status(text, text) to authenticated;

create or replace function private.aitask_cancel_client_links(p_workspace_id text, p_client_id text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update private.aitask_client_links set revoked_at = now()
  where workspace_id = p_workspace_id and client_id = p_client_id and revoked_at is null;
  get diagnostics v_count = row_count;
  perform private.aitask_client_link_apply(p_workspace_id, p_client_id, 'sign_out');
  return v_count;
end;
$$;
revoke all on function private.aitask_cancel_client_links(text, text) from public, anon, authenticated;

create or replace function public.aitask_revoke_client_links(p_workspace_id text, p_client_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if not private.aitask_can_send_client_link(p_workspace_id, p_client_id) then
    raise exception using errcode = '42501', message = 'Only this company''s Project Manager can cancel its client links.';
  end if;
  v_count := private.aitask_cancel_client_links(p_workspace_id, p_client_id);
  perform private.aitask_client_link_audit(p_workspace_id, private.aitask_member_id(p_workspace_id), 'client_link.cancel', p_client_id,
    jsonb_build_object('links', v_count));
  return jsonb_build_object('ok', true, 'cancelled', v_count);
end;
$$;
revoke all on function public.aitask_revoke_client_links(text, text) from public, anon;
grant execute on function public.aitask_revoke_client_links(text, text) to authenticated;

create or replace function private.aitask_notify_client_link_locked(p_link private.aitask_client_links, p_client_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipient text;
  v_notification_id text;
  v_previous text := current_setting('aitask.server_notification', true);
begin
  perform set_config('aitask.server_notification', 'true', true);
  for v_recipient in
    select member.id from public.aitask_members member
    where member.workspace_id = p_link.workspace_id
      and case when exists (select 1 from public.aitask_members creator
          where creator.workspace_id = p_link.workspace_id and creator.id = p_link.created_by)
        then member.id = p_link.created_by else member.is_super_admin end
  loop
    v_notification_id := 'N-client-link-locked-' || p_link.id || '-' || v_recipient;
    insert into public.aitask_entities(workspace_id, entity_type, entity_id, data)
    values (p_link.workspace_id, 'notification', v_notification_id, jsonb_build_object(
      'id', v_notification_id,
      'targetUserId', v_recipient,
      'title', 'Client Link Locked',
      'message', 'The private link for ' || p_client_name || ' was locked after 5 wrong tries. Check the saved phone number and send a new link.',
      'route', jsonb_build_object('page', 'clients', 'entityId', p_link.client_id),
      'iconType', 'alert',
      'category', 'account',
      'importance', 'action',
      'isRead', false,
      'readByUserIds', '[]'::jsonb,
      'createdAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
    on conflict (workspace_id, entity_type, entity_id) do nothing;
  end loop;
  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_link.workspace_id;
  perform set_config('aitask.server_notification', coalesce(v_previous, ''), true);
end;
$$;
revoke all on function private.aitask_notify_client_link_locked(private.aitask_client_links, text) from public, anon, authenticated;

-- Server only: check a link with the digits, and prepare the company's member.
create or replace function public.aitask_verify_client_link(p_token_hash text, p_digits text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link private.aitask_client_links%rowtype;
  v_client public.aitask_entities%rowtype;
  v_name text;
  v_phone text;
  v_member_id text;
begin
  select link.* into v_link from private.aitask_client_links link
  where link.token_hash = p_token_hash for update;
  if not found or v_link.revoked_at is not null or v_link.expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;
  if v_link.locked_at is not null then return jsonb_build_object('ok', false, 'reason', 'locked'); end if;

  select client.* into v_client from public.aitask_entities client
  where client.workspace_id = v_link.workspace_id and client.entity_type = 'client' and client.entity_id = v_link.client_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unavailable'); end if;
  v_name := btrim(coalesce(v_client.data ->> 'clientName', ''));
  v_phone := private.aitask_phone_digits(v_client.data ->> 'phone');
  if v_name = '' or v_phone is null or (select count(*) from public.aitask_entities other
      where other.workspace_id = v_link.workspace_id and other.entity_type = 'client'
        and other.client_key = v_client.client_key) <> 1 then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;

  if p_digits is null or p_digits !~ '^[0-9]{6}$' or right(v_phone, 6) <> p_digits then
    update private.aitask_client_links
    set failed_attempts = failed_attempts + 1,
        locked_at = case when failed_attempts + 1 >= 5 then now() end
    where id = v_link.id returning * into v_link;
    if v_link.locked_at is null then
      return jsonb_build_object('ok', false, 'reason', 'wrong_digits', 'attemptsLeft', 5 - v_link.failed_attempts);
    end if;
    perform private.aitask_notify_client_link_locked(v_link, v_name);
    perform private.aitask_client_link_audit(v_link.workspace_id, null, 'client_link.lock', v_link.client_id,
      jsonb_build_object('linkId', v_link.id));
    return jsonb_build_object('ok', false, 'reason', 'locked');
  end if;

  update private.aitask_client_links set failed_attempts = 0, last_used_at = now() where id = v_link.id;

  -- Two people opening links of a new company at once must share one member.
  perform pg_advisory_xact_lock(hashtextextended('aitask-client-link:' || v_link.workspace_id || ':' || v_link.client_id, 0));
  select access.member_id into v_member_id from private.aitask_client_link_access access
  where access.workspace_id = v_link.workspace_id and access.client_id = v_link.client_id;
  if v_member_id is null then
    v_member_id := 'client-link-' || gen_random_uuid();
    insert into public.aitask_members(id, workspace_id, name, role, department, departments, client_name, must_reset_password)
    values (v_member_id, v_link.workspace_id, v_name || ' (client link)', 'Client', 'Client', array['Client'], v_name, false);
    insert into private.aitask_client_link_access(workspace_id, client_id, member_id)
    values (v_link.workspace_id, v_link.client_id, v_member_id);
    update public.aitask_workspaces set version = version + 1, updated_at = now() where id = v_link.workspace_id;
  else
    perform private.aitask_client_link_apply(v_link.workspace_id, v_link.client_id, 'rename', v_name);
  end if;

  return jsonb_build_object('ok', true, 'linkId', v_link.id, 'taskId', v_link.task_id,
    'authUserId', (select member.auth_user_id from public.aitask_members member where member.id = v_member_id));
end;
$$;
revoke all on function public.aitask_verify_client_link(text, text) from public, anon, authenticated;
grant execute on function public.aitask_verify_client_link(text, text) to service_role;

-- Server only: connect the login account, unless the link was cancelled in
-- between or another sign-in connected one first. Returns the one to use.
create or replace function public.aitask_attach_client_link_user(p_link_id uuid, p_auth_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link private.aitask_client_links%rowtype;
  v_member public.aitask_members%rowtype;
begin
  select link.* into v_link from private.aitask_client_links link where link.id = p_link_id for update;
  if not found or v_link.revoked_at is not null or v_link.locked_at is not null or v_link.expires_at <= now() then
    return null;
  end if;
  select member.* into v_member
  from private.aitask_client_link_access access
  join public.aitask_members member on member.id = access.member_id
  where access.workspace_id = v_link.workspace_id and access.client_id = v_link.client_id
  for update;
  if not found or v_member.role <> 'Client' or v_member.is_super_admin then return null; end if;
  if v_member.auth_user_id is null then
    if not exists (select 1 from auth.users where id = p_auth_user_id and raw_app_meta_data ? 'aitask_client_link') then
      return null;
    end if;
    update public.aitask_members set auth_user_id = p_auth_user_id where id = v_member.id returning * into v_member;
    update public.aitask_workspaces set version = version + 1, updated_at = now() where id = v_link.workspace_id;
  end if;
  update private.aitask_client_link_access set access_until = greatest(coalesce(access_until, v_link.expires_at), v_link.expires_at)
  where member_id = v_member.id;
  perform private.aitask_client_link_audit(v_link.workspace_id, v_member.id, 'client_link.open', v_link.client_id,
    jsonb_build_object('linkId', v_link.id));
  return v_member.auth_user_id;
end;
$$;
revoke all on function public.aitask_attach_client_link_user(uuid, uuid) from public, anon, authenticated;
grant execute on function public.aitask_attach_client_link_user(uuid, uuid) to service_role;

-- A changed phone number cancels old links; a rename carries over; a deleted
-- company loses its link member. Client access goes by company name, so when a
-- second company takes a name, both are signed out until one is renamed.
create or replace function private.aitask_sync_client_links()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_same_name text;
begin
  if tg_op = 'DELETE' then
    perform private.aitask_cancel_client_links(old.workspace_id, old.entity_id);
    perform private.aitask_client_link_apply(old.workspace_id, old.entity_id, 'remove');
    return null;
  end if;
  if tg_op = 'UPDATE' and private.aitask_phone_digits(new.data ->> 'phone') is distinct from private.aitask_phone_digits(old.data ->> 'phone') then
    perform private.aitask_cancel_client_links(new.workspace_id, new.entity_id);
  end if;
  if tg_op = 'UPDATE' and new.data ->> 'clientName' is distinct from old.data ->> 'clientName' and btrim(coalesce(new.data ->> 'clientName', '')) <> '' then
    perform private.aitask_client_link_apply(new.workspace_id, new.entity_id, 'rename', btrim(new.data ->> 'clientName'));
  end if;
  if (tg_op = 'INSERT' or new.client_key is distinct from old.client_key) and exists (
    select 1 from public.aitask_entities other
    where other.workspace_id = new.workspace_id and other.entity_type = 'client'
      and other.client_key = new.client_key and other.entity_id <> new.entity_id
  ) then
    for v_same_name in
      select company.entity_id from public.aitask_entities company
      where company.workspace_id = new.workspace_id and company.entity_type = 'client' and company.client_key = new.client_key
      order by company.entity_id
    loop
      perform private.aitask_client_link_apply(new.workspace_id, v_same_name, 'sign_out');
    end loop;
  end if;
  return null;
end;
$$;
revoke all on function private.aitask_sync_client_links() from public, anon, authenticated;
create trigger aitask_sync_client_links_insert after insert on public.aitask_entities
for each row when (new.entity_type = 'client')
execute function private.aitask_sync_client_links();
create trigger aitask_sync_client_links_update after update of data on public.aitask_entities
for each row when (old.entity_type = 'client' and old.data is distinct from new.data)
execute function private.aitask_sync_client_links();
create trigger aitask_sync_client_links_delete after delete on public.aitask_entities
for each row when (old.entity_type = 'client')
execute function private.aitask_sync_client_links();

-- Removing the link member (Boss deletes the account) also cancels the links.
create or replace function private.aitask_client_link_access_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.aitask_client_links set revoked_at = now()
  where workspace_id = old.workspace_id and client_id = old.client_id and revoked_at is null;
  return null;
end;
$$;
revoke all on function private.aitask_client_link_access_removed() from public, anon, authenticated;
create trigger aitask_client_link_access_removed after delete on private.aitask_client_link_access
for each row execute function private.aitask_client_link_access_removed();

-- The person using a link may not rename the member (approvals must keep
-- saying they came through the client link) or turn it into a password login.
create or replace function private.aitask_guard_client_link_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) = old.auth_user_id
    and (new.name is distinct from old.name or new.email is distinct from old.email or new.avatar is distinct from old.avatar)
    and exists (select 1 from private.aitask_client_link_access access where access.member_id = old.id) then
    raise check_violation using message = 'A client link account cannot be edited.';
  end if;
  return new;
end;
$$;
revoke all on function private.aitask_guard_client_link_member() from public, anon, authenticated;
create trigger aitask_guard_client_link_member before update on public.aitask_members
for each row execute function private.aitask_guard_client_link_member();

create or replace function private.aitask_guard_client_link_login()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password
    or new.email is distinct from old.email or new.phone is distinct from old.phone then
    raise check_violation using message = 'A client link account has no password or email sign-in.';
  end if;
  return new;
end;
$$;
revoke all on function private.aitask_guard_client_link_login() from public, anon, authenticated;
grant execute on function private.aitask_guard_client_link_login() to supabase_auth_admin;
create trigger aitask_guard_client_link_login before update on auth.users
for each row when (old.raw_app_meta_data ? 'aitask_client_link')
execute function private.aitask_guard_client_link_login();

-- Sign out companies whose last link has expired, and clear leftovers.
create or replace function private.aitask_expire_client_links()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_access record;
  v_count integer := 0;
begin
  for v_access in
    select access.workspace_id, access.client_id from private.aitask_client_link_access access
    where access.access_until <= now()
  loop
    perform private.aitask_client_link_apply(v_access.workspace_id, v_access.client_id, 'sign_out');
    v_count := v_count + 1;
  end loop;
  -- Login accounts made for a sign-in that never finished.
  delete from auth.users account
  where account.raw_app_meta_data ? 'aitask_client_link' and account.created_at < now() - interval '1 hour'
    and not exists (select 1 from public.aitask_members member where member.auth_user_id = account.id);
  delete from private.aitask_client_links where expires_at < now() - interval '90 days';
  return v_count;
end;
$$;
revoke all on function private.aitask_expire_client_links() from public, anon, authenticated;
select cron.schedule('aitask-client-link-expiry', '*/5 * * * *', $$select private.aitask_expire_client_links();$$)
where not exists (select 1 from cron.job where jobname = 'aitask-client-link-expiry');
