begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

-- Faster row visibility (12 Dec 2026): the set-based list must give every
-- role exactly the tasks and projects the per-record checks allow.
set local session_replication_role = replica;
insert into public.aitask_workspaces(id, name) values ('ws-fast-vis', 'Fast visibility');

create temporary table fv_members(id text, role text, deps text[], client text, n int);
insert into fv_members values
  ('fv-pm', 'Project Manager', '{Management}', null, 1),
  ('fv-hod', 'HOD', '{Designer}', null, 2),
  ('fv-staff', 'Staff', '{Designer}', null, 3),
  ('fv-staff2', 'Staff', '{"Video Editor"}', null, 4),
  ('fv-client', 'Client', '{Client}', 'Alpha Co', 5);

insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
select ('00000000-0000-4000-9100-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', id || '@fast.test', 'x', now(), now()
from fv_members;

insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name)
select id, 'ws-fast-vis', ('00000000-0000-4000-9100-00000000000' || n)::uuid, id, id || '@fast.test', role, deps[1], deps, client
from fv_members;

insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, client_id, client_key, created_by, assigned_to, data) values
  ('ws-fast-vis', 'client', 'alpha', null, 'alpha', 'alpha co', 'fv-pm', null, '{"id":"alpha","clientName":"Alpha Co","createdBy":"fv-pm"}'),
  ('ws-fast-vis', 'client', 'beta', null, 'beta', 'beta co', 'fv-hod', null, '{"id":"beta","clientName":"Beta Co","createdBy":"fv-hod"}'),
  ('ws-fast-vis', 'project', 'p-alpha', 'alpha', 'alpha', 'alpha co', 'fv-pm', null,
    '{"id":"p-alpha","clientId":"alpha","clientName":"Alpha Co","createdBy":"fv-pm","projectManagerIds":["fv-pm"],"hodMemberIds":["fv-hod"],"staffMemberIds":["fv-staff"]}'),
  ('ws-fast-vis', 'project', 'p-beta', 'beta', 'beta', 'beta co', 'fv-hod', null,
    '{"id":"p-beta","clientId":"beta","clientName":"Beta Co","createdBy":"fv-hod","projectManagerIds":[],"hodMemberIds":[]}'),
  ('ws-fast-vis', 'project', 'p-open', 'beta', 'beta', 'beta co', null, null,
    '{"id":"p-open","clientId":"beta","clientName":"Beta Co"}'),
  ('ws-fast-vis', 'task', 't-design', 'p-alpha', 'alpha', 'alpha co', 'fv-pm', 'fv-staff',
    '{"id":"t-design","projectId":"p-alpha","clientName":"Alpha Co","assignedTo":"fv-staff","createdBy":"fv-pm","department":"Designer"}'),
  ('ws-fast-vis', 'task', 't-video', 'p-beta', 'beta', 'beta co', 'fv-hod', 'fv-staff2',
    '{"id":"t-video","projectId":"p-beta","clientName":"Beta Co","assignedTo":"fv-staff2","createdBy":"fv-hod","department":"Video Editor"}'),
  ('ws-fast-vis', 'task', 't-second', 'p-beta', 'beta', 'beta co', 'fv-hod', 'fv-staff2',
    '{"id":"t-second","projectId":"p-beta","clientName":"Beta Co","assignedTo":"fv-staff2","secondaryAssigneeId":"fv-staff","createdBy":"fv-hod","department":"Video Editor"}'),
  ('ws-fast-vis', 'task', 't-loose', null, 'beta', 'beta co', 'fv-pm', '',
    '{"id":"t-loose","clientName":"Beta Co","assignedTo":"","assignedBy":"fv-pm","createdBy":"fv-pm","department":"Designer"}'),
  ('ws-fast-vis', 'task', 't-hod', 'p-beta', 'beta', 'beta co', 'fv-pm', 'fv-staff2',
    '{"id":"t-hod","projectId":"p-beta","clientName":"Beta Co","assignedTo":"fv-staff2","responsibleHodId":"fv-hod","createdBy":"fv-pm","department":"Designer"}');
set local session_replication_role = origin;

create function pg_temp.act_as(p_member text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', member.auth_user_id, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', member.auth_user_id::text, true)
  from public.aitask_members member where member.id = p_member;
$$;

create function pg_temp.listed(p_kind text) returns setof text language sql as $$
  select entity_id from private.aitask_rls_visible_entities() where kind = p_kind and workspace_id = 'ws-fast-vis';
$$;
create function pg_temp.allowed(p_kind text) returns setof text language sql as $$
  select entity.entity_id from public.aitask_entities entity
  where entity.workspace_id = 'ws-fast-vis' and entity.entity_type = p_kind
    and case p_kind
      when 'task' then private.aitask_can_view_task('ws-fast-vis', entity.entity_id)
      else private.aitask_can_view_project('ws-fast-vis', entity.entity_id)
    end;
$$;

select pg_temp.act_as('fv-pm');
select set_eq($$select * from pg_temp.listed('task')$$, $$select * from pg_temp.allowed('task')$$, 'PM: the same tasks as the per-task check');
select set_eq($$select * from pg_temp.listed('project')$$, $$select * from pg_temp.allowed('project')$$, 'PM: the same projects as the per-project check');
select pg_temp.act_as('fv-hod');
select set_eq($$select * from pg_temp.listed('task')$$, $$select * from pg_temp.allowed('task')$$, 'HOD: the same tasks');
select set_eq($$select * from pg_temp.listed('project')$$, $$select * from pg_temp.allowed('project')$$, 'HOD: the same projects');
select pg_temp.act_as('fv-staff');
select set_eq($$select * from pg_temp.listed('task')$$, $$select * from pg_temp.allowed('task')$$, 'Staff: the same tasks');
select set_eq($$select * from pg_temp.listed('project')$$, $$select * from pg_temp.allowed('project')$$, 'Staff: the same projects');
select pg_temp.act_as('fv-staff2');
select set_eq($$select * from pg_temp.listed('task')$$, $$select * from pg_temp.allowed('task')$$, 'Second staff member: the same tasks');
select set_eq($$select * from pg_temp.listed('project')$$, $$select * from pg_temp.allowed('project')$$, 'Second staff member: the same projects');
select pg_temp.act_as('fv-client');
select set_eq($$select * from pg_temp.listed('task')$$, $$select * from pg_temp.allowed('task')$$, 'Client: the same tasks');
select set_eq($$select * from pg_temp.listed('client')$$, $$values ('alpha')$$, 'Client: only their own company');

select * from finish();
rollback;
