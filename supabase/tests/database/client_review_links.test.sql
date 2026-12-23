begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- Private client links: who can send them, what the digits check allows, and
-- that cancelling, expiry and a changed phone number end access at once
-- (22 Dec 2026).
insert into public.aitask_workspaces(id, name) values ('pgtap-links', 'Links');
insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000a101', 'authenticated', 'authenticated', 'cl-boss@aitask.local', '{}', '{}'),
  ('00000000-0000-0000-0000-00000000a102', 'authenticated', 'authenticated', 'cl-pm@aitask.local', '{}', '{}'),
  ('00000000-0000-0000-0000-00000000a103', 'authenticated', 'authenticated', 'cl-pm2@aitask.local', '{}', '{}'),
  ('00000000-0000-0000-0000-00000000a104', 'authenticated', 'authenticated', 'cl-staff@aitask.local', '{}', '{}'),
  ('00000000-0000-0000-0000-00000000a105', 'authenticated', 'authenticated', 'cl-one@client-link.aitask.invalid', '{"aitask_client_link":true}', '{}'),
  ('00000000-0000-0000-0000-00000000a106', 'authenticated', 'authenticated', 'cl-two@client-link.aitask.invalid', '{"aitask_client_link":true}', '{}'),
  ('00000000-0000-0000-0000-00000000a107', 'authenticated', 'authenticated', 'cl-three@client-link.aitask.invalid', '{"aitask_client_link":true}', '{}'),
  ('00000000-0000-0000-0000-00000000a108', 'authenticated', 'authenticated', 'cl-four@client-link.aitask.invalid', '{"aitask_client_link":true}', '{}'),
  ('00000000-0000-0000-0000-00000000a109', 'authenticated', 'authenticated', 'cl-five@client-link.aitask.invalid', '{"aitask_client_link":true}', '{}');
insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name, is_super_admin) values
  ('cl-boss', 'pgtap-links', '00000000-0000-0000-0000-00000000a101', 'Boss', 'cl-boss@aitask.local', 'Project Manager', 'Management', '{}', null, true),
  ('cl-pm', 'pgtap-links', '00000000-0000-0000-0000-00000000a102', 'Own PM', 'cl-pm@aitask.local', 'Project Manager', 'Management', '{}', null, false),
  ('cl-pm2', 'pgtap-links', '00000000-0000-0000-0000-00000000a103', 'Other PM', 'cl-pm2@aitask.local', 'Project Manager', 'Management', '{}', null, false),
  ('cl-staff', 'pgtap-links', '00000000-0000-0000-0000-00000000a104', 'Staff', 'cl-staff@aitask.local', 'Staff', 'Designer', '{Designer}', null, false);
insert into public.aitask_entities(workspace_id, entity_type, entity_id, created_by, client_key, data) values
  ('pgtap-links', 'client', 'CL-A', 'cl-pm', 'alpha', '{"id":"CL-A","createdBy":"cl-pm","clientName":"Alpha","phone":"012-345 6789"}'),
  ('pgtap-links', 'client', 'CL-B', 'cl-pm', 'beta', '{"id":"CL-B","createdBy":"cl-pm","clientName":"Beta","phone":"+65 9123 4567"}'),
  ('pgtap-links', 'client', 'CL-C', 'cl-pm', 'gamma', '{"id":"CL-C","createdBy":"cl-pm","clientName":"Gamma"}'),
  ('pgtap-links', 'client', 'CL-D', 'cl-pm', 'twin', '{"id":"CL-D","createdBy":"cl-pm","clientName":"Twin","phone":"0123456789"}'),
  ('pgtap-links', 'client', 'CL-E', 'cl-pm', 'twin', '{"id":"CL-E","createdBy":"cl-pm","clientName":"Twin","phone":"0123456780"}');
insert into public.aitask_entities(workspace_id, entity_type, entity_id, created_by, assigned_to, client_key, data) values
  ('pgtap-links', 'task', 'T-A', 'cl-pm', 'cl-staff', 'alpha', '{"id":"T-A","createdBy":"cl-pm","title":"Alpha poster","clientName":"Alpha","assignedTo":"cl-staff","status":"In Progress","visibility":"client-visible"}'),
  ('pgtap-links', 'task', 'T-A2', 'cl-pm', 'cl-staff', 'alpha', '{"id":"T-A2","createdBy":"cl-pm","title":"Alpha internal","clientName":"Alpha","assignedTo":"cl-staff","status":"In Progress","visibility":"internal"}'),
  ('pgtap-links', 'task', 'T-B', 'cl-pm', 'cl-staff', 'beta', '{"id":"T-B","createdBy":"cl-pm","title":"Beta poster","clientName":"Beta","assignedTo":"cl-staff","status":"In Progress","visibility":"client-visible"}');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;
create function pg_temp.as_server() returns void language sql as $$
  select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'service_role', true);
$$;
create function pg_temp.hash(p_token text) returns text language sql as $$
  select encode(extensions.digest(p_token, 'sha256'), 'hex');
$$;
create temp table made(name text primary key, result jsonb);
grant all on made to authenticated, service_role;

-- Phone numbers
select is(private.aitask_phone_digits('012-345 6789'), '60123456789', 'a local number gets the country code');
select is(private.aitask_phone_digits('+60 12-345 6789'), '60123456789', 'the same number written internationally matches');
select is(private.aitask_phone_digits('+65 9123 4567'), '6591234567', 'a foreign number is kept');
select is(private.aitask_phone_digits('123456'), null, 'six digits alone are not a phone number');
select is(private.aitask_phone_digits('012-3456789 / 013-9876543'), null, 'two numbers in one field are not usable');

-- Who can call what
select ok(not has_function_privilege('anon', 'public.aitask_create_client_link(text,text,text)', 'execute'), 'signed-out visitors cannot create links');
select ok(not has_function_privilege('anon', 'public.aitask_client_link_status(text,text)', 'execute'), 'signed-out visitors cannot read link status');
select ok(not has_function_privilege('anon', 'public.aitask_revoke_client_links(text,text)', 'execute'), 'signed-out visitors cannot cancel links');
select ok(not has_function_privilege('anon', 'public.aitask_verify_client_link(text,text)', 'execute'), 'signed-out visitors cannot check digits directly');
select ok(not has_function_privilege('authenticated', 'public.aitask_verify_client_link(text,text)', 'execute'), 'members cannot check digits directly');
select ok(not has_function_privilege('authenticated', 'public.aitask_attach_client_link_user(uuid,uuid)', 'execute'), 'members cannot attach a login');
select ok(not has_table_privilege('authenticated', 'private.aitask_client_links', 'select'), 'members cannot read stored links');
select ok(not has_table_privilege('service_role', 'private.aitask_client_links', 'select'), 'the server key cannot read stored links directly');

select pg_temp.act_as('00000000-0000-0000-0000-00000000a104');
set local role authenticated;
select throws_ok($$select public.aitask_create_client_link('pgtap-links', 'CL-A')$$, '42501', null, 'Staff cannot create a link');
select is(public.aitask_client_link_status('pgtap-links', 'CL-A') ->> 'reason', 'forbidden', 'Staff cannot read link status');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-00000000a103');
set local role authenticated;
select throws_ok($$select public.aitask_create_client_link('pgtap-links', 'CL-A')$$, '42501', null, 'another company''s PM cannot create a link');
select throws_ok($$select public.aitask_revoke_client_links('pgtap-links', 'CL-A')$$, '42501', null, 'another company''s PM cannot cancel links');
reset role;

-- The company's PM
select pg_temp.act_as('00000000-0000-0000-0000-00000000a102');
set local role authenticated;
select is(public.aitask_create_client_link('pgtap-links', 'CL-C') ->> 'reason', 'phone_missing', 'a company without a phone number is refused');
select is(public.aitask_create_client_link('pgtap-links', 'CL-D') ->> 'reason', 'duplicate_name', 'two companies with one name are refused');
select is(public.aitask_create_client_link('pgtap-links', 'CL-A', 'T-B') ->> 'reason', 'task_unavailable', 'a delivery of another company is refused');
select is(public.aitask_create_client_link('pgtap-links', 'CL-A', 'T-A2') ->> 'reason', 'task_unavailable', 'an internal task is refused');
insert into made values
  ('a1', public.aitask_create_client_link('pgtap-links', 'CL-A', 'T-A')),
  ('a2', public.aitask_create_client_link('pgtap-links', 'CL-A')),
  ('b1', public.aitask_create_client_link('pgtap-links', 'CL-B'));
select ok((select result ->> 'token' ~ '^[A-Za-z0-9_-]{43}$' from made where name = 'a1'), 'the link carries a 256-bit random token');
select is((select result ->> 'phone' from made where name = 'a1'), '60123456789', 'and the number to send it to');
select is(jsonb_array_length(public.aitask_client_link_status('pgtap-links', 'CL-A') -> 'links'), 2, 'the PM sees both links');
select ok(public.aitask_client_link_status('pgtap-links', 'CL-A')::text not like '%' || (select result ->> 'token' from made where name = 'a1') || '%', 'but never the link itself again');
reset role;
select ok(not exists (select 1 from private.aitask_client_links where token_hash = (select result ->> 'token' from made where name = 'a1')), 'only a hash is stored');

-- Digits
select pg_temp.as_server();
set local role service_role;
select is(public.aitask_verify_client_link(repeat('0', 64), '456789') ->> 'reason', 'unavailable', 'the right digits without a link do nothing');
select is(public.aitask_verify_client_link(pg_temp.hash(result ->> 'token'), '111111'), '{"ok":false,"reason":"wrong_digits","attemptsLeft":4}'::jsonb, 'wrong digits are refused and counted') from made where name = 'a1';
select is(public.aitask_verify_client_link(pg_temp.hash(result ->> 'token'), '234567') ->> 'ok', 'false', 'another company''s digits do not open this link') from made where name = 'a1';
insert into made select 'v1', public.aitask_verify_client_link(pg_temp.hash(result ->> 'token'), '456789') from made where name = 'a1';
select is((select result ->> 'ok' from made where name = 'v1'), 'true', 'the last 6 digits open the link');
select is((select result ->> 'taskId' from made where name = 'v1'), 'T-A', 'and say which delivery to show');
select is((select result ->> 'authUserId' from made where name = 'v1'), null, 'no login exists yet');
select is(public.aitask_attach_client_link_user((select (result ->> 'linkId')::uuid from made where name = 'v1'), '00000000-0000-0000-0000-00000000a104'), null, 'an ordinary account cannot be attached');
select is(public.aitask_attach_client_link_user((select (result ->> 'linkId')::uuid from made where name = 'v1'), '00000000-0000-0000-0000-00000000a105')::text, '00000000-0000-0000-0000-00000000a105', 'the link login is attached');
select is(public.aitask_attach_client_link_user((select (result ->> 'linkId')::uuid from made where name = 'v1'), '00000000-0000-0000-0000-00000000a106')::text, '00000000-0000-0000-0000-00000000a105', 'a second sign-in shares the first login');
reset role;
select is((select failed_attempts from private.aitask_client_links where id = (select (result ->> 'linkId')::uuid from made where name = 'a1')), 0, 'a correct answer clears earlier wrong tries');
select is((select role || '/' || client_name || '/' || name || '/' || is_super_admin || '/' || must_reset_password from public.aitask_members where auth_user_id = '00000000-0000-0000-0000-00000000a105'),
  'Client/Alpha/Alpha (client link)/false/false', 'it is a plain Client member of that company');

-- What the client can do
select pg_temp.act_as('00000000-0000-0000-0000-00000000a105');
set local role authenticated;
select is((select jsonb_agg(task ->> 'id') from jsonb_array_elements(public.aitask_read_client_portal('pgtap-links') -> 'tasks') task), '["T-A"]'::jsonb, 'the client sees only its own visible work');
select is((select count(*)::integer from public.aitask_members), 1, 'and no team members');
select is((select count(*)::integer from public.aitask_entities where client_key = 'beta'), 0, 'and nothing of another company');
select throws_ok($$select public.aitask_create_client_link('pgtap-links', 'CL-A')$$, '42501', null, 'the client cannot create links');
reset role;
-- As a security-definer save would run it: the client's identity, the owner's rights.
select throws_ok($$update public.aitask_members set name = 'Boss' where auth_user_id = auth.uid()$$, '23514', null, 'the client cannot rename itself');
select pg_temp.as_server();
select throws_ok($$update auth.users set encrypted_password = 'x' where id = '00000000-0000-0000-0000-00000000a105'$$, '23514', null, 'the link login cannot get a password');
select throws_ok($$update auth.users set email = 'me@example.com' where id = '00000000-0000-0000-0000-00000000a105'$$, '23514', null, 'or another email');

-- A rename carries over
select pg_temp.act_as('00000000-0000-0000-0000-00000000a101');
update public.aitask_entities set client_key = 'alpha new', data = data || '{"clientName":"Alpha New"}' where workspace_id = 'pgtap-links' and entity_id = 'CL-A';
select is((select client_name || '/' || name from public.aitask_members where auth_user_id = '00000000-0000-0000-0000-00000000a105'), 'Alpha New/Alpha New (client link)', 'a renamed company keeps its access');
-- Writing the same number differently is not a change
update public.aitask_entities set data = data || '{"phone":"+60 12 345 6789"}' where workspace_id = 'pgtap-links' and entity_id = 'CL-A';
select is((select count(*)::integer from private.aitask_client_links where client_id = 'CL-A' and revoked_at is null), 2, 'reformatting the same number keeps the links');

-- Cancel by the PM ends everything at once, as the PM (not the server)
select pg_temp.act_as('00000000-0000-0000-0000-00000000a102');
set local role authenticated;
select is(public.aitask_client_link_status('pgtap-links', 'CL-A') ->> 'signedIn', 'true', 'the PM sees that the client has access');
select is(public.aitask_revoke_client_links('pgtap-links', 'CL-A') ->> 'cancelled', '2', 'the PM cancels both links');
select is(auth.uid()::text, '00000000-0000-0000-0000-00000000a102', 'the PM''s identity is put back');
select throws_ok($$insert into public.aitask_members(id, workspace_id, name, role, department, departments) values ('sneak', 'pgtap-links', 'x', 'Staff', 'Designer', '{Designer}')$$, null, null, 'and member protection still applies');
reset role;
select ok(not exists (select 1 from auth.users where id = '00000000-0000-0000-0000-00000000a105'), 'the login is deleted');
select pg_temp.act_as('00000000-0000-0000-0000-00000000a105');
set local role authenticated;
select throws_ok($$select public.aitask_read_client_portal('pgtap-links')$$, '42501', null, 'an old session reads nothing');
select is((select count(*)::integer from public.aitask_entities), 0, 'through any route');
reset role;
select pg_temp.as_server();
set local role service_role;
select is(public.aitask_verify_client_link(pg_temp.hash(result ->> 'token'), '456789') ->> 'reason', 'unavailable', 'a cancelled link stays closed') from made where name = 'a1';
select is(public.aitask_attach_client_link_user((select (result ->> 'linkId')::uuid from made where name = 'v1'), '00000000-0000-0000-0000-00000000a106'), null, 'and a sign-in caught in between is refused');

-- Lock after 5 wrong tries
select public.aitask_verify_client_link(pg_temp.hash(result ->> 'token'), '000000') from made, generate_series(1, 4) where name = 'b1';
select is(public.aitask_verify_client_link(pg_temp.hash(result ->> 'token'), '000000') ->> 'reason', 'locked', 'the fifth wrong try locks the link') from made where name = 'b1';
select is(public.aitask_verify_client_link(pg_temp.hash(result ->> 'token'), '234567') ->> 'reason', 'locked', 'the right digits no longer open it') from made where name = 'b1';
reset role;
select is((select string_agg(data ->> 'targetUserId' || ' ' || (data ->> 'title'), ',') from public.aitask_entities where workspace_id = 'pgtap-links' and entity_type = 'notification'),
  'cl-pm Client Link Locked', 'the PM who made it is told once');

-- A changed number cancels links, even when the PM saves it
select pg_temp.act_as('00000000-0000-0000-0000-00000000a102');
set local role authenticated;
insert into made values ('b2', public.aitask_create_client_link('pgtap-links', 'CL-B'));
reset role;
select pg_temp.as_server();
insert into made select 'v2', public.aitask_verify_client_link(pg_temp.hash(result ->> 'token'), '234567') from made where name = 'b2';
select is(public.aitask_attach_client_link_user((select (result ->> 'linkId')::uuid from made where name = 'v2'), '00000000-0000-0000-0000-00000000a106')::text, '00000000-0000-0000-0000-00000000a106', 'Beta signs in');
select pg_temp.act_as('00000000-0000-0000-0000-00000000a102');
update public.aitask_entities set data = data || '{"phone":"+65 9123 9999"}' where workspace_id = 'pgtap-links' and entity_id = 'CL-B';
select pg_temp.as_server();
select ok(not exists (select 1 from auth.users where id = '00000000-0000-0000-0000-00000000a106'), 'a new phone number signs the client out');
select is(public.aitask_verify_client_link(pg_temp.hash(result ->> 'token'), '239999') ->> 'reason', 'unavailable', 'and closes the old link') from made where name = 'b2';

-- Expiry
select pg_temp.act_as('00000000-0000-0000-0000-00000000a101');
set local role authenticated;
insert into made values ('b3', public.aitask_create_client_link('pgtap-links', 'CL-B'));
reset role;
select pg_temp.as_server();
insert into made select 'v3', public.aitask_verify_client_link(pg_temp.hash(result ->> 'token'), '239999') from made where name = 'b3';
select isnt(public.aitask_attach_client_link_user((select (result ->> 'linkId')::uuid from made where name = 'v3'), '00000000-0000-0000-0000-00000000a107'), null, 'the super admin''s link works too');
select is(private.aitask_expire_client_links(), 0, 'nothing expires early');
update private.aitask_client_links set expires_at = now() - interval '1 minute' where client_id = 'CL-B';
update private.aitask_client_link_access set access_until = now() - interval '1 minute' where client_id = 'CL-B';
select is(public.aitask_verify_client_link(pg_temp.hash(result ->> 'token'), '239999') ->> 'reason', 'unavailable', 'an expired link is closed') from made where name = 'b3';
select is(private.aitask_expire_client_links(), 1, 'expiry signs the company out');
select ok(not exists (select 1 from auth.users where id = '00000000-0000-0000-0000-00000000a107'), 'and deletes the login');

-- A second company with the same name: access goes by name, so nobody stays in
select pg_temp.act_as('00000000-0000-0000-0000-00000000a102');
set local role authenticated;
insert into made values ('b4', public.aitask_create_client_link('pgtap-links', 'CL-B'));
reset role;
select pg_temp.as_server();
insert into made select 'v4', public.aitask_verify_client_link(pg_temp.hash(result ->> 'token'), '239999') from made where name = 'b4';
select isnt(public.aitask_attach_client_link_user((select (result ->> 'linkId')::uuid from made where name = 'v4'), '00000000-0000-0000-0000-00000000a108'), null, 'Beta signs in again');
select pg_temp.act_as('00000000-0000-0000-0000-00000000a103');
select throws_ok($$insert into public.aitask_entities(workspace_id, entity_type, entity_id, created_by, client_key, data) values
  ('pgtap-links', 'client', 'CL-B2', 'cl-pm2', 'beta', '{"id":"CL-B2","createdBy":"cl-pm2","clientName":"Beta","phone":"0129998888"}')$$,
  '23514', 'Another company already uses that name.', 'a PM cannot add a second company with that name');
select ok(exists (select 1 from auth.users where id = '00000000-0000-0000-0000-00000000a108'), 'and the refusal leaves the client signed in');
-- Companies that shared a name before that rule, or database maintenance, can
-- still reach this state, so the sign-out is checked without the rule.
alter table public.aitask_entities disable trigger aitask_guard_unique_company_name;
insert into public.aitask_entities(workspace_id, entity_type, entity_id, created_by, client_key, data) values
  ('pgtap-links', 'client', 'CL-B2', 'cl-pm2', 'beta', '{"id":"CL-B2","createdBy":"cl-pm2","clientName":"Beta","phone":"0129998888"}');
select is(auth.uid()::text, '00000000-0000-0000-0000-00000000a103', 'the other PM''s identity is put back');
select pg_temp.as_server();
select ok(not exists (select 1 from auth.users where id = '00000000-0000-0000-0000-00000000a108'), 'another PM adding a company with that name signs the client out');
select is(public.aitask_verify_client_link(pg_temp.hash(result ->> 'token'), '239999') ->> 'reason', 'unavailable', 'and the link stays closed while two companies share the name') from made where name = 'b4';
select pg_temp.act_as('00000000-0000-0000-0000-00000000a101');
update public.aitask_entities set client_key = 'beta two', data = data || '{"clientName":"Beta Two"}' where workspace_id = 'pgtap-links' and entity_id = 'CL-B2';
select pg_temp.as_server();
insert into made select 'v5', public.aitask_verify_client_link(pg_temp.hash(result ->> 'token'), '239999') from made where name = 'b4';
select isnt(public.aitask_attach_client_link_user((select (result ->> 'linkId')::uuid from made where name = 'v5'), '00000000-0000-0000-0000-00000000a109'), null, 'the same link works again once one is renamed');
select pg_temp.act_as('00000000-0000-0000-0000-00000000a101');
update public.aitask_entities set client_key = 'beta', data = data || '{"clientName":"Beta"}' where workspace_id = 'pgtap-links' and entity_id = 'CL-B2';
select ok(not exists (select 1 from auth.users where id = '00000000-0000-0000-0000-00000000a109'), 'renaming a company to that name signs the client out too');
alter table public.aitask_entities enable trigger aitask_guard_unique_company_name;

-- Deleting the company
delete from public.aitask_entities where workspace_id = 'pgtap-links' and entity_type = 'task' and entity_id = 'T-B';
delete from public.aitask_entities where workspace_id = 'pgtap-links' and entity_type = 'client' and entity_id = 'CL-B';
select is((select count(*)::integer from public.aitask_members where client_name = 'Beta'), 0, 'a deleted company leaves no link member');
select ok((select count(*) >= 5 from public.aitask_audit_events where workspace_id = 'pgtap-links' and action like 'client_link.%'), 'every step is in the audit record');

select * from finish();
rollback;
