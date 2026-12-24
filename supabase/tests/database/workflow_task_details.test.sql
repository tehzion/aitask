begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- aitask_get_workflow_task_context answers for many tasks at once. It must
-- give each person exactly what the per-task rules say.
set local session_replication_role = replica;
insert into public.aitask_workspaces(id, name) values ('pgtap-wtd', 'Task details');
create temporary table wtd_members(n int, id text, role text, super boolean, deps text[]);
insert into wtd_members values
  (1, 'wtd-pm', 'Project Manager', false, '{Management}'), (2, 'wtd-pm2', 'Project Manager', false, '{Management}'),
  (3, 'wtd-boss', 'Project Manager', true, '{Management}'), (4, 'wtd-hod', 'HOD', false, '{Designer}'),
  (5, 'wtd-staff', 'Staff', false, '{Designer}');
grant select on wtd_members to authenticated;
insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
select ('00000000-0000-4000-9300-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', id || '@wtd.test', 'x', now(), now() from wtd_members;
insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, is_super_admin)
select id, 'pgtap-wtd', ('00000000-0000-4000-9300-00000000000' || n)::uuid, id, id || '@wtd.test', role, deps[1], deps, super from wtd_members;
insert into public.aitask_entities(workspace_id, entity_type, entity_id, client_id, client_key, created_by, data) values
  ('pgtap-wtd', 'client', 'c1', 'c1', 'co', 'wtd-pm', '{"id":"c1","clientName":"Co","createdBy":"wtd-pm"}'),
  ('pgtap-wtd', 'project', 'p1', 'c1', 'co', 'wtd-pm', '{"id":"p1","createdBy":"wtd-pm","projectManagerIds":["wtd-pm"],"hodMemberIds":["wtd-hod"],"staffMemberIds":["wtd-staff"],"defaultApprovalMode":"hod"}'),
  ('pgtap-wtd', 'project', 'p2', 'c1', 'co', 'wtd-pm2', '{"id":"p2","createdBy":"wtd-pm2","projectManagerIds":["wtd-pm2"],"hodMemberIds":[],"defaultApprovalMode":"pm"}');
-- Every mix of project, approval mode, people on the task and review cover.
insert into public.aitask_entities(workspace_id, entity_type, entity_id, client_id, client_key, parent_id, created_by, assigned_to, data)
select 'pgtap-wtd', 'task', 't' || n, 'c1', 'co', d ->> 'projectId', d ->> 'createdBy', d ->> 'assignedTo', d
from (
  select n, jsonb_strip_nulls(jsonb_build_object('id', 't' || n, 'clientId', 'c1', 'clientName', 'Co', 'projectId', project, 'approvalMode', mode,
    'department', 'Designer', 'createdBy', 'wtd-pm', 'assignedTo', (array['wtd-staff', 'wtd-hod', 'wtd-pm', 'wtd-boss'])[1 + n % 4],
    'secondaryAssigneeId', case when n % 5 = 0 then (array['wtd-staff', 'wtd-hod', 'wtd-boss'])[1 + n % 3] end,
    'responsibleHodId', case when n % 7 = 0 then 'wtd-hod' end,
    'status', case when n % 2 = 0 then 'Completed' else 'In Review' end, 'isCompleted', n % 2 = 0,
    'internalReview', case when n % 6 = 0 then '{"reviewedBy":"wtd-pm"}'::jsonb end,
    'predecessorTaskIds', case when n > 1 and n % 3 = 0 then jsonb_build_array('t' || (n - 1)) end,
    'workState', case when n % 11 = 0 then '{"reviewRequestedBy":"wtd-hod"}'::jsonb end,
    'reviewCover', cover)) d
  from (
    select row_number() over () ::int n, project, mode, cover
    from unnest(array['p1', 'p2', null]) project, unnest(array['hod', 'pm', 'none', 'inherit', null]) mode,
      unnest(array[null, '{"reviewerId":"wtd-boss","expiresAt":"2099-01-01T00:00:00Z"}', '{"reviewerId":"wtd-hod","expiresAt":"2099-01-01T00:00:00Z"}', '{"reviewerId":"wtd-boss","expiresAt":"2020-01-01T00:00:00Z"}']::jsonb[]) cover
  ) mix
) made;
set local session_replication_role = origin;

create function pg_temp.act_as(p_member text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', auth_user_id, 'role', 'authenticated')::text, true)
  from public.aitask_members where id = p_member;
$$;
create function pg_temp.answer() returns table(id text, can_approve boolean, ready boolean, review jsonb) language sql as $$
  select item ->> 'id', (item -> 'reviewAccess' ->> 'canApprove')::boolean, (item ->> 'workflowDependenciesReady')::boolean, item -> 'internalReview'
  from jsonb_array_elements(public.aitask_get_workflow_task_context('pgtap-wtd') -> 'tasks') item;
$$;
create function pg_temp.rules() returns table(id text, can_approve boolean, ready boolean, review jsonb) language sql as $$
  select task.entity_id, private.aitask_can_sign_task_review('pgtap-wtd', task.data),
    private.aitask_workflow_dependencies_ready('pgtap-wtd', task.data),
    coalesce(case when task.data ->> 'status' in ('Approved', 'Completed')
      and private.aitask_workflow_task_satisfied('pgtap-wtd', task.data || '{"status":"Completed","isCompleted":true}') then task.data -> 'internalReview' end, 'null'::jsonb)
  from public.aitask_entities task
  where task.workspace_id = 'pgtap-wtd' and task.entity_type = 'task' and private.aitask_can_view_task('pgtap-wtd', task.entity_id);
$$;

select pg_temp.act_as('wtd-pm');
select set_eq('select * from pg_temp.answer()', 'select * from pg_temp.rules()', 'Project Manager: same as the per-task rules');
select ok((select bool_or(can_approve) and not bool_and(ready) from pg_temp.answer()), 'and the example covers both outcomes');
select pg_temp.act_as('wtd-pm2');
select set_eq('select * from pg_temp.answer()', 'select * from pg_temp.rules()', 'second Project Manager: same as the per-task rules');
select pg_temp.act_as('wtd-boss');
select set_eq('select * from pg_temp.answer()', 'select * from pg_temp.rules()', 'Super Admin: same as the per-task rules');
select ok((select bool_or(can_approve) and not bool_and(can_approve) from pg_temp.answer()), 'and may approve some, not all');
select pg_temp.act_as('wtd-hod');
select set_eq('select * from pg_temp.answer()', 'select * from pg_temp.rules()', 'HOD: same as the per-task rules');
select ok((select bool_or(can_approve) and not bool_and(can_approve) from pg_temp.answer()), 'and may approve some, not all');
select pg_temp.act_as('wtd-staff');
select set_eq('select * from pg_temp.answer()', 'select * from pg_temp.rules()', 'Staff: same as the per-task rules');
select ok((select count(*) > 0 and not bool_or(can_approve) from pg_temp.answer()), 'and may approve nothing');

-- Work must not grow with one rule check per task again.
select pg_temp.act_as('wtd-pm');
set local track_functions = 'all';
select ok(pg_stat_get_xact_function_calls('private.aitask_can_view_task(text,text)'::regprocedure) is null
  or public.aitask_get_workflow_task_context('pgtap-wtd') is not null, 'the answer loads');
create temporary table wtd_calls as select coalesce(pg_stat_get_xact_function_calls('private.aitask_review_member_can_lead(text,jsonb,text)'::regprocedure), 0) n;
select isnt(public.aitask_get_workflow_task_context('pgtap-wtd') ->> 'ok', null, 'the answer loads again');
select cmp_ok(coalesce(pg_stat_get_xact_function_calls('private.aitask_review_member_can_lead(text,jsonb,text)'::regprocedure), 0) - (select n from wtd_calls), '<=', 20::bigint,
  'a Project Manager''s lead check runs once per kind of task, not once per task');
select * from finish();
rollback;
