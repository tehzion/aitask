begin;

create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000009101', 'authenticated', 'authenticated', 'teamcal-tt@aitask.local', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000009102', 'authenticated', 'authenticated', 'teamcal-jy@aitask.local', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000009103', 'authenticated', 'authenticated', 'teamcal-boss@aitask.local', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000009104', 'authenticated', 'authenticated', 'teamcal-staff@aitask.local', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now());
insert into public.aitask_workspaces(id, name) values ('pgtap-team-cal', 'PM team calendar');
insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, permissions, is_super_admin) values
  ('tc-tt', 'pgtap-team-cal', '00000000-0000-0000-0000-000000009101', 'TT', 'teamcal-tt@aitask.local', 'Project Manager', 'Management', array['Management'], '{}'::jsonb, false),
  ('tc-jy', 'pgtap-team-cal', '00000000-0000-0000-0000-000000009102', 'JY', 'teamcal-jy@aitask.local', 'Project Manager', 'Management', array['Management'], '{}'::jsonb, false),
  ('tc-boss', 'pgtap-team-cal', '00000000-0000-0000-0000-000000009103', 'Boss', 'teamcal-boss@aitask.local', 'Project Manager', 'Management', array['Management'], '{}'::jsonb, true),
  ('tc-staff', 'pgtap-team-cal', '00000000-0000-0000-0000-000000009104', 'Staff', 'teamcal-staff@aitask.local', 'Staff', 'Designer', array['Designer'], '{}'::jsonb, false);

set local session_replication_role = replica;
insert into public.aitask_entities (workspace_id, entity_type, entity_id, created_by, data) values
  ('pgtap-team-cal', 'task', 'jy-created', 'tc-jy', '{"id":"jy-created","title":"JY created","startDate":"2026-12-05","dueDate":"2026-12-06","status":"Pending","assignedTo":"tc-staff","clientName":"A","description":"private"}'),
  ('pgtap-team-cal', 'task', 'jy-assigned', 'tc-staff', '{"id":"jy-assigned","title":"JY assigned","startDate":"2026-12-10","dueDate":"","status":"In Progress","assignedBy":"tc-jy","assignedTo":"tc-staff","clientName":"B"}'),
  ('pgtap-team-cal', 'task', 'jy-cancelled', 'tc-jy', '{"id":"jy-cancelled","title":"JY cancelled","startDate":"2026-12-05","dueDate":"2026-12-06","status":"Cancelled","assignedTo":"tc-staff"}'),
  ('pgtap-team-cal', 'task', 'jy-january', 'tc-jy', '{"id":"jy-january","title":"JY january","startDate":"2027-01-20","dueDate":"2027-01-21","status":"Pending","assignedTo":"tc-staff"}'),
  ('pgtap-team-cal', 'task', 'boss-own', 'tc-boss', '{"id":"boss-own","title":"Boss own","startDate":"2026-12-05","dueDate":"2026-12-06","status":"Pending","assignedTo":"tc-staff"}'),
  ('pgtap-team-cal', 'task', 'tt-own', 'tc-tt', '{"id":"tt-own","title":"TT own","startDate":"2026-12-05","dueDate":"2026-12-06","status":"Pending","assignedTo":"tc-staff"}');
set local session_replication_role = origin;

set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000009101', true);

select is(
  (select string_agg(item ->> 'id', ',' order by item ->> 'id') from jsonb_array_elements(public.aitask_read_pm_team_calendar('pgtap-team-cal', '2026-11-24', '2027-01-07')) item),
  'jy-assigned,jy-created',
  'a PM sees the other PM''s tasks in range, not cancelled ones, the owner''s, or their own'
);
select is(
  (select item ->> 'ownerPmId' from jsonb_array_elements(public.aitask_read_pm_team_calendar('pgtap-team-cal', '2026-11-24', '2027-01-07')) item where item ->> 'id' = 'jy-assigned'),
  'tc-jy',
  'a task assigned by another PM belongs to that PM'
);
select is(
  (select public.aitask_read_pm_team_calendar('pgtap-team-cal', '2026-11-24', '2027-01-07') -> 0 ? 'description'),
  false,
  'only calendar fields are shared'
);
select throws_ok(
  $$ select public.aitask_read_pm_team_calendar('pgtap-team-cal', '2026-01-01', '2027-01-07') $$,
  '22023', null,
  'a range longer than 120 days is refused'
);

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000009102', true);
select is(
  (select string_agg(item ->> 'id', ',') from jsonb_array_elements(public.aitask_read_pm_team_calendar('pgtap-team-cal', '2026-11-24', '2027-01-07')) item),
  'tt-own',
  'the other PM sees the first PM''s tasks in turn'
);

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000009104', true);
select throws_ok(
  $$ select public.aitask_read_pm_team_calendar('pgtap-team-cal', '2026-11-24', '2027-01-07') $$,
  '42501', null,
  'staff cannot read the team calendar'
);

reset role;
select is(
  has_function_privilege('anon', 'public.aitask_read_pm_team_calendar(text, date, date)', 'EXECUTE'),
  false,
  'signed-out visitors cannot call the team calendar'
);

select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', '', true);

select * from finish();
rollback;
