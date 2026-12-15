begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into public.aitask_workspaces(id, name) values ('pgtap-errors', 'Errors');
insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000009701', 'authenticated', 'authenticated', 'err-staff@aitask.local', '{}', '{}'),
  ('00000000-0000-0000-0000-000000009702', 'authenticated', 'authenticated', 'err-outsider@aitask.local', '{}', '{}');
insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name)
values ('err-staff', 'pgtap-errors', '00000000-0000-0000-0000-000000009701', 'Owner PM', 'err-staff@aitask.local', 'Project Manager', 'Management', '{}', null);

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;

-- Access
select ok(not has_function_privilege('anon', 'public.aitask_report_client_error(text,text,text,text,text,text,text)', 'execute'),
  'signed-out visitors cannot report errors');
select ok(not has_table_privilege('authenticated', 'private.aitask_client_errors', 'select'),
  'members cannot read the error log');
select ok(not has_function_privilege('authenticated', 'private.aitask_cleanup_old_notifications(interval)', 'execute'),
  'members cannot run the notification cleanup');

-- Reporting
select pg_temp.act_as('00000000-0000-0000-0000-000000009701');
set local role authenticated;
select is(public.aitask_report_client_error('pgtap-errors', 'render', 'Cannot read x', 'at A', '/clients/c1?tab=plan#cycle-1', 'v3.0.0', 'UA'), true,
  'a member reports a crash');
select is(public.aitask_report_client_error('pgtap-errors', 'render', 'Cannot read x', 'at A', '/clients/c1', 'v3.0.0', 'UA'), true,
  'the same crash again is accepted');
select is(public.aitask_report_client_error('pgtap-errors', 'nonsense', 'x'), false, 'an unknown kind is refused');
select is(public.aitask_report_client_error('pgtap-errors', 'error', ''), false, 'an empty message is refused');
reset role;

select is((select count(*)::integer from private.aitask_client_errors where workspace_id = 'pgtap-errors'), 1,
  'a repeat is counted, not stored again');
select is((select occurrences from private.aitask_client_errors where workspace_id = 'pgtap-errors'), 2, 'and counted twice');
select is((select route || ' ' || member_role from private.aitask_client_errors where workspace_id = 'pgtap-errors'), '/clients/c1 Project Manager',
  'the page is stored without its query or anchor, with the reporter''s role');

select pg_temp.act_as('00000000-0000-0000-0000-000000009702');
set local role authenticated;
select is(public.aitask_report_client_error('pgtap-errors', 'error', 'boom'), false, 'a non-member cannot report into the workspace');
reset role;

-- Rate limit: 30 different errors per person per hour.
select pg_temp.act_as('00000000-0000-0000-0000-000000009701');
set local role authenticated;
select is((select count(*)::integer from generate_series(1, 40) n
  where public.aitask_report_client_error('pgtap-errors', 'error', 'distinct ' || n)), 29,
  'at most 30 different errors are kept per hour');
reset role;

-- Notification cleanup: older than 60 days goes, recent stays.
insert into public.aitask_entities(workspace_id, entity_type, entity_id, data) values
  ('pgtap-errors', 'notification', 'old-note', jsonb_build_object('id', 'old-note', 'title', 'Old', 'message', 'Old', 'targetUserId', 'err-staff',
    'createdAt', to_char((now() - interval '61 days') at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
  ('pgtap-errors', 'notification', 'new-note', jsonb_build_object('id', 'new-note', 'title', 'New', 'message', 'New', 'targetUserId', 'err-staff',
    'createdAt', to_char((now() - interval '59 days') at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')));
select ok(private.aitask_cleanup_old_notifications() >= 1, 'the cleanup deletes old notifications');
select is((select string_agg(entity_id, ',' order by entity_id) from public.aitask_entities
  where workspace_id = 'pgtap-errors' and entity_type = 'notification'), 'new-note', 'only the recent notification is left');

select * from finish();
rollback;
