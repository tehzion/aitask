begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

insert into public.aitask_workspaces(id, name)
values ('pgtap-two-assignees', 'Two assignees');

insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
select id, 'authenticated', 'authenticated', email, '{}', '{}'
from (values
  ('00000000-0000-0000-0000-000000003621'::uuid, 'assignee-pm@aitask.local'),
  ('00000000-0000-0000-0000-000000003622', 'assignee-primary@aitask.local'),
  ('00000000-0000-0000-0000-000000003623', 'assignee-second@aitask.local')
) as accounts(id, email);

insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments)
values
  ('two-pm', 'pgtap-two-assignees', '00000000-0000-0000-0000-000000003621', 'PM', 'assignee-pm@aitask.local', 'Project Manager', 'Operation', array['Operation']),
  ('two-primary', 'pgtap-two-assignees', '00000000-0000-0000-0000-000000003622', 'Primary', 'assignee-primary@aitask.local', 'Staff', 'Designer', array['Designer']),
  ('two-second', 'pgtap-two-assignees', '00000000-0000-0000-0000-000000003623', 'Second', 'assignee-second@aitask.local', 'Staff', 'Video Editor', array['Video Editor']);

insert into public.aitask_entities(workspace_id, entity_type, entity_id, data)
values
  ('pgtap-two-assignees', 'client', 'two-company', '{"id":"two-company","clientName":"Two Co","createdBy":"two-pm"}'),
  ('pgtap-two-assignees', 'service_cycle', 'two-cycle', '{"id":"two-cycle","clientId":"two-company","clientName":"Two Co","status":"Published"}'),
  ('pgtap-two-assignees', 'deliverable', 'two-output', '{"id":"two-output","clientId":"two-company","cycleId":"two-cycle","taskIds":["two-task"],"status":"In Progress"}');
insert into storage.objects(bucket_id, name, owner_id, metadata)
values ('client-service-files', 'pgtap-two-assignees/two-company/two-cycle/output.pdf',
  '00000000-0000-0000-0000-000000003623', '{"mimetype":"application/pdf","size":128}');

create function pg_temp.two_assignee_task(action text, id text, patch jsonb)
returns text language sql as $$
  select public.aitask_execute_command(
    'pgtap-two-assignees', gen_random_uuid(),
    case action when 'insert' then 'task.create' when 'delete' then 'task.delete' else 'task.update' end,
    jsonb_build_array(jsonb_build_object(
      'kind', 'entity', 'action', action, 'entityType', 'task', 'entityId', id,
      'expectedVersion', case when action = 'insert' then 0 else (
        select version from public.aitask_entities
        where workspace_id = 'pgtap-two-assignees' and entity_type = 'task' and entity_id = id
      ) end,
      'data', case action
        when 'insert' then jsonb_build_object(
          'id', id, 'title', 'Shared task', 'clientId', 'two-company', 'clientName', 'Two Co',
          'createdBy', 'two-pm', 'department', 'Designer', 'assignedTo', 'two-primary',
          'status', 'Pending', 'isCompleted', false, 'approvalMode', 'none'
        ) || patch
        when 'update' then ((
          select data from public.aitask_entities
          where workspace_id = 'pgtap-two-assignees' and entity_type = 'task' and entity_id = id
        ) || patch) - case when patch ? '__legacy' then array['__legacy','secondaryAssigneeId'] else '{}'::text[] end
        else null
      end
    ))
  ) ->> 'ok';
$$;

select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000003621', true);
set local role authenticated;
select is(pg_temp.two_assignee_task('insert', 'two-task', '{"secondaryAssigneeId":"two-second","serviceCycleId":"two-cycle","deliverableId":"two-output"}'), 'true', 'PM can create a task with two assignees');
select is(pg_temp.two_assignee_task('insert', 'two-other-task', '{}'), 'true', 'Existing single-assignee creation still works');
select is(pg_temp.two_assignee_task('update', 'two-task', '{"secondaryAssigneeId":"two-primary"}'), 'false', 'PM cannot assign the same member twice');
select is(pg_temp.two_assignee_task('update', 'two-task', '{"secondaryAssigneeId":"two-pm"}'), 'false', 'Only active Staff can be added as a second assignee');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000003623', true);
select is((select count(*)::integer from public.aitask_entities where workspace_id = 'pgtap-two-assignees' and entity_type = 'task'), 1, 'Second assignee sees the shared task through RLS');
select is(pg_temp.two_assignee_task('update', 'two-task', '{"status":"In Progress","notes":"Second person started"}'), 'true', 'Second assignee can start work and update execution notes');
select is(private.aitask_can_comment_task('pgtap-two-assignees', 'two-task'), true, 'Second assignee can comment on the shared task');
select is(pg_temp.two_assignee_task('update', 'two-task', '{"outputAttachments":[{"id":"two-file","bucket":"client-service-files","path":"pgtap-two-assignees/two-company/two-cycle/output.pdf","uploadedBy":"two-second","name":"output.pdf"}]}'), 'true', 'Second assignee can attach a validated output file');
select is((select data -> 'workState' ->> 'acceptedBy' from public.aitask_entities where workspace_id = 'pgtap-two-assignees' and entity_id = 'two-task'), null::text, 'Starting as second assignee does not accept for the primary');
select is(pg_temp.two_assignee_task('update', 'two-task', '{"workState":{"acceptedBy":"two-second"}}'), 'false', 'Second assignee cannot accept the primary assignment');
select is(pg_temp.two_assignee_task('update', 'two-task', '{"secondaryAssigneeId":null}'), 'false', 'Second assignee cannot change the assignment');
select is(pg_temp.two_assignee_task('update', 'two-task', '{"status":"Completed","isCompleted":true}'), 'false', 'Second assignee cannot close the primary assignment');
select is(pg_temp.two_assignee_task('delete', 'two-task', '{}'), 'false', 'Second assignee cannot delete the task');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000003622', true);
select is(pg_temp.two_assignee_task('update', 'two-task', '{"workState":{"acceptedBy":"two-primary"}}'), 'true', 'Primary assignee can still accept work');
select is((select data -> 'workState' ->> 'acceptedBy' from public.aitask_entities where workspace_id = 'pgtap-two-assignees' and entity_id = 'two-task'), 'two-primary', 'Primary acceptance is recorded');
select is(pg_temp.two_assignee_task('update', 'two-task', '{"notes":"Updated by cached client","__legacy":true}'), 'true', 'Cached clients can still edit the task without the new field');
select is((select data ->> 'secondaryAssigneeId' from public.aitask_entities where workspace_id = 'pgtap-two-assignees' and entity_id = 'two-task'), 'two-second', 'A cached client does not clear the second assignee');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000003621', true);
select is(pg_temp.two_assignee_task('update', 'two-task', '{"secondaryAssigneeId":null}'), 'true', 'PM can remove the second assignee while work is active');
select is((select data -> 'workState' ->> 'acceptedBy' from public.aitask_entities where workspace_id = 'pgtap-two-assignees' and entity_id = 'two-task'), 'two-primary', 'Removing the second assignee keeps the primary acceptance');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000003623', true);
select is((select count(*)::integer from public.aitask_entities where workspace_id = 'pgtap-two-assignees' and entity_type = 'task'), 0, 'Removing the assignment removes task visibility');

reset role;
select * from finish();
rollback;
