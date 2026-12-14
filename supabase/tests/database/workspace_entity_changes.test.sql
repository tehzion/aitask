begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

-- Reload only what changed (12 Dec 2026).
insert into public.aitask_workspaces(id, name) values ('pgtap-entity-changes', 'Entity changes');

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
select id, 'authenticated', 'authenticated', email, '{}', '{}'
from (values
  ('00000000-0000-0000-0000-000000009301'::uuid, 'ec-pm@aitask.local'),
  ('00000000-0000-0000-0000-000000009302', 'ec-client@aitask.local')
) as accounts(id, email);

insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name)
values
  ('ec-pm', 'pgtap-entity-changes', '00000000-0000-0000-0000-000000009301', 'PM', 'ec-pm@aitask.local', 'Project Manager', 'Management', '{}', null),
  ('ec-client', 'pgtap-entity-changes', '00000000-0000-0000-0000-000000009302', 'Client', 'ec-client@aitask.local', 'Client', 'Client', array['Client'], 'Change Co');

-- The setup is written without triggers, so it leaves no history of its own.
set local session_replication_role = replica;
insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data) values
  ('pgtap-entity-changes', 'client', 'change-co', null, '{"id":"change-co","clientName":"Change Co","createdBy":"ec-pm"}'),
  ('pgtap-entity-changes', 'project', 'change-project', 'change-co',
    '{"id":"change-project","name":"Work","clientId":"change-co","clientName":"Change Co","createdBy":"ec-pm","projectManagerIds":["ec-pm"]}'),
  ('pgtap-entity-changes', 'task', 'change-task', 'change-project',
    '{"id":"change-task","title":"Draft","clientId":"change-co","clientName":"Change Co","projectId":"change-project","assignedTo":"ec-pm","createdBy":"ec-pm","department":"Designer","status":"Pending","priority":"Medium","serviceType":"Design","isCompleted":false,"visibility":"internal","startDate":"2026-12-01","dueDate":"2026-12-20"}'),
  ('pgtap-entity-changes', 'task_status', 'status-review', null, '{"status":"Review"}');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;
set local session_replication_role = origin;
create function pg_temp.changes() returns jsonb language sql as $$
  select public.aitask_entity_changes('pgtap-entity-changes', now() - interval '1 minute');
$$;
-- Clears the history between steps (the history table is otherwise immutable).
create function pg_temp.clear_history() returns void language plpgsql as $$
begin
  set local session_replication_role = replica;
  delete from public.aitask_entity_history where workspace_id = 'pgtap-entity-changes';
  set local session_replication_role = origin;
end;
$$;

-- The member rows above were recorded in the history; start from a clean one.
select pg_temp.clear_history();

select pg_temp.act_as('00000000-0000-0000-0000-000000009302');
set local role authenticated;
select throws_ok($$select public.aitask_entity_changes('pgtap-entity-changes', now())$$, '42501', null, 'a client account cannot list changes');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000009301');
set local role authenticated;
select is(pg_temp.changes() -> 'full', 'false'::jsonb, 'nothing changed since: no full reload');
select is(pg_temp.changes() -> 'changes', '[]'::jsonb, 'nothing changed since: no records');
select is(public.aitask_entity_changes('pgtap-entity-changes', null) -> 'full', 'true'::jsonb, 'no starting point means a full reload');
select is(public.aitask_entity_changes('pgtap-entity-changes', now() - interval '2 days') -> 'full', 'true'::jsonb, 'an old starting point means a full reload');
reset role;

-- An ordinary task edit lists just that task.
update public.aitask_entities set data = jsonb_set(data, '{title}', '"Final"') where workspace_id = 'pgtap-entity-changes' and entity_id = 'change-task';
update public.aitask_entities set data = '{"status":"In review"}' where workspace_id = 'pgtap-entity-changes' and entity_id = 'status-review';
set local role authenticated;
select is(pg_temp.changes() -> 'full', 'false'::jsonb, 'a title change does not need a full reload');
select is((select jsonb_agg(item order by item ->> 'id') from jsonb_array_elements(pg_temp.changes() -> 'changes') item),
  '[{"id":"change-task","type":"task"},{"id":"status-review","type":"task_status"}]'::jsonb, 'the changed records are listed by type and id');
select ok(position('Final' in pg_temp.changes()::text) = 0, 'the list carries no record contents');
reset role;

-- Reassigning a task may change who sees it: reload everything.
update public.aitask_entities set data = jsonb_set(data, '{assignedTo}', '""') where workspace_id = 'pgtap-entity-changes' and entity_id = 'change-task';
set local role authenticated;
select is(pg_temp.changes() -> 'full', 'true'::jsonb, 'a reassigned task needs a full reload');
reset role;
select pg_temp.clear_history();

-- So does any project change.
update public.aitask_entities set data = jsonb_set(data, '{name}', '"Renamed"') where workspace_id = 'pgtap-entity-changes' and entity_id = 'change-project';
set local role authenticated;
select is(pg_temp.changes() -> 'full', 'true'::jsonb, 'a project change needs a full reload');
reset role;
select pg_temp.clear_history();

-- Notifications are not in the change list, so they do not count toward the 300-change limit.
insert into public.aitask_entities(workspace_id, entity_type, entity_id, target_user_id, data)
select 'pgtap-entity-changes', 'notification', 'change-note-' || g, 'ec-pm', jsonb_build_object('id', 'change-note-' || g, 'targetUserId', 'ec-pm', 'message', 'Note', 'read', false) from generate_series(1, 301) g;
set local role authenticated;
select is(pg_temp.changes() -> 'full', 'false'::jsonb, 'many notifications do not force a full reload');
reset role;

select * from finish();
rollback;
