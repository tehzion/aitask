begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

-- Super admins can list and dismiss crash reports and get one alert a day
-- when new ones arrive; nobody else can (system gaps, 16 Dec 2026).
insert into public.aitask_workspaces(id, name) values ('pgtap-crash-view', 'Crash view');
insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000009901', 'authenticated', 'authenticated', 'cv-boss@aitask.local', '{}', '{}'),
  ('00000000-0000-0000-0000-000000009902', 'authenticated', 'authenticated', 'cv-pm@aitask.local', '{}', '{}');
insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name, is_super_admin) values
  ('cv-boss', 'pgtap-crash-view', '00000000-0000-0000-0000-000000009901', 'Boss', 'cv-boss@aitask.local', 'Project Manager', 'Management', '{}', null, true),
  ('cv-pm', 'pgtap-crash-view', '00000000-0000-0000-0000-000000009902', 'Plain PM', 'cv-pm@aitask.local', 'Project Manager', 'Management', '{}', null, false);

insert into private.aitask_client_errors(workspace_id, auth_user_id, member_role, kind, message, route, occurrences, first_seen_at, last_seen_at) values
  ('pgtap-crash-view', '00000000-0000-0000-0000-000000009902', 'Project Manager', 'render', 'Cannot read x', '/clients', 3, now() - interval '2 hours', now() - interval '1 hour'),
  ('pgtap-crash-view', '00000000-0000-0000-0000-000000009902', 'Project Manager', 'error', 'Old crash', '/tasks', 1, now() - interval '3 days', now() - interval '3 days');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;

-- Access
select ok(not has_function_privilege('anon', 'public.aitask_list_client_errors(text,integer)', 'execute'),
  'signed-out visitors cannot list crash reports');
select ok(not has_function_privilege('anon', 'public.aitask_dismiss_client_errors(text,bigint[])', 'execute'),
  'signed-out visitors cannot dismiss crash reports');
select ok(not has_function_privilege('authenticated', 'private.aitask_notify_new_client_errors(interval)', 'execute'),
  'members cannot run the crash alert');
select ok(not has_function_privilege('authenticated', 'private.aitask_cleanup_cron_history(interval)', 'execute'),
  'members cannot run the job history cleanup');

-- A Project Manager who is not a super admin is refused.
select pg_temp.act_as('00000000-0000-0000-0000-000000009902');
set local role authenticated;
select throws_ok($$select * from public.aitask_list_client_errors('pgtap-crash-view')$$, '42501',
  'Only super admins can view crash reports.', 'a PM cannot list crash reports');
select throws_ok($$select public.aitask_dismiss_client_errors('pgtap-crash-view', array[1]::bigint[])$$, '42501',
  'Only super admins can dismiss crash reports.', 'a PM cannot dismiss crash reports');
reset role;

-- The super admin sees both, newest first, with who hit them.
select pg_temp.act_as('00000000-0000-0000-0000-000000009901');
set local role authenticated;
select is((select count(*)::integer from public.aitask_list_client_errors('pgtap-crash-view')), 2, 'the super admin lists crash reports');
select is((select message from public.aitask_list_client_errors('pgtap-crash-view') limit 1), 'Cannot read x', 'newest first');
select is((select member_name || ' ' || occurrences from public.aitask_list_client_errors('pgtap-crash-view') limit 1), 'Plain PM 3',
  'with the member''s name and how often');
select throws_ok($$select * from public.aitask_list_client_errors('pgtap-other-workspace')$$, '42501',
  'Only super admins can view crash reports.', 'a super admin of one workspace cannot list another''s');
reset role;

-- The daily alert: one notification per super admin, only for new reports.
select is(private.aitask_notify_new_client_errors(), 1, 'one alert is sent');
select is(private.aitask_notify_new_client_errors(), 0, 'running again the same day sends nothing more');
select is((select data ->> 'targetUserId' || ' ' || (data -> 'route' ->> 'page') || ' ' || (data -> 'route' ->> 'entityId')
  from public.aitask_entities where workspace_id = 'pgtap-crash-view' and entity_type = 'notification'),
  'cv-boss settings crash-reports', 'it goes to the super admin and opens crash reports');
select ok((select data ->> 'message' like '1 new crash report in the last day (3 times in all)%'
  from public.aitask_entities where workspace_id = 'pgtap-crash-view' and entity_type = 'notification'),
  'it counts only the new report');

-- Dismissing removes only the chosen report.
select set_config('pgtap.old_crash_id',
  (select id::text from private.aitask_client_errors where workspace_id = 'pgtap-crash-view' and message = 'Old crash'), true);
select pg_temp.act_as('00000000-0000-0000-0000-000000009901');
set local role authenticated;
select is(public.aitask_dismiss_client_errors('pgtap-crash-view', array[current_setting('pgtap.old_crash_id')::bigint]), 1,
  'the super admin dismisses one report');
reset role;
select is((select count(*)::integer from private.aitask_client_errors where workspace_id = 'pgtap-crash-view'), 1,
  'the other report stays');

select * from finish();
rollback;
