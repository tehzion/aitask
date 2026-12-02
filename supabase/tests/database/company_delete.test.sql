begin;

create extension if not exists pgtap with schema extensions;
select plan(6);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000915', 'authenticated', 'authenticated', 'pgtap-hod-delete@aitask.local', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000916', 'authenticated', 'authenticated', 'pgtap-plain-delete@aitask.local', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now());

insert into public.aitask_workspaces(id, name)
values ('pgtap-company-delete', 'HOD company deletion test workspace');

insert into public.aitask_members(
  id, workspace_id, auth_user_id, name, email, role, department, departments, permissions
) values
  (
    'pgtap-hod-delete', 'pgtap-company-delete',
    '00000000-0000-0000-0000-000000000915', 'HOD Delete',
    'pgtap-hod-delete@aitask.local', 'Staff', 'Designer', array['Designer'],
    '{"deleteClients": true}'::jsonb
  ),
  (
    'pgtap-plain-delete', 'pgtap-company-delete',
    '00000000-0000-0000-0000-000000000916', 'Plain Delete',
    'pgtap-plain-delete@aitask.local', 'Staff', 'Designer', array['Designer'],
    '{}'::jsonb
  );

insert into public.aitask_entities(workspace_id, entity_type, entity_id, data)
values
  ('pgtap-company-delete', 'client', 'pgtap-delete-client', '{"id":"pgtap-delete-client","clientName":"Delete Co","createdBy":"pgtap-hod-delete"}'::jsonb),
  ('pgtap-company-delete', 'client', 'pgtap-keep-client', '{"id":"pgtap-keep-client","clientName":"Keep Co"}'::jsonb);

-- Delete companies does not bypass the edit requirement, even for its creator.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000915', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select is((public.aitask_execute_command('pgtap-company-delete',gen_random_uuid(),'client.delete',
  jsonb_build_array(jsonb_build_object('kind','entity','action','delete','entityType','client','entityId','pgtap-delete-client','expectedVersion',1)))->>'ok')::boolean,
  false,'Delete companies alone does not permit deleting an uneditable company');
reset role;
select is((select count(*)::integer from public.aitask_entities where workspace_id='pgtap-company-delete' and entity_id='pgtap-delete-client'),1,'denied deletion preserves the company');
select set_config('request.jwt.claim.sub','',true);
update public.aitask_members set permissions=permissions||'{"manageAssignedClients":true}'::jsonb
where workspace_id='pgtap-company-delete' and id='pgtap-hod-delete';
insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
('pgtap-company-delete','task','delete-assigned-task','{"id":"delete-assigned-task","title":"Assigned company work","clientId":"pgtap-delete-client","clientName":"Delete Co","department":"Designer","assignedTo":"pgtap-hod-delete","createdBy":"pgtap-hod-delete"}');
insert into public.aitask_entities(workspace_id, entity_type, entity_id, data)
values
  ('pgtap-company-delete', 'service_pricing_snapshot', 'delete-published-price',
    '{"id":"delete-published-price","clientId":"pgtap-delete-client","parentType":"service_cycle","parentId":"delete-published-cycle","totalMinor":1000}'),
  ('pgtap-company-delete', 'service_cycle', 'delete-published-cycle',
    '{"id":"delete-published-cycle","clientId":"pgtap-delete-client","status":"Published","publishedAt":"2026-11-01T00:00:00Z","pricingSnapshotId":"delete-published-price"}');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000915',true);
set local role authenticated;

select is(
  (public.aitask_execute_command(
    'pgtap-company-delete', gen_random_uuid(), 'client.delete',
    jsonb_build_array(jsonb_build_object(
      'kind', 'entity', 'action', 'delete', 'entityType', 'client', 'entityId', 'pgtap-delete-client',
      'expectedVersion', (select version from public.aitask_entities where workspace_id = 'pgtap-company-delete' and entity_type = 'client' and entity_id = 'pgtap-delete-client')
    ))
  ) ->> 'ok')::boolean,
  true,
  'a member with Delete companies can delete a company they can edit'
);

reset role;
select is(
  (select count(*)::integer from public.aitask_entities
   where workspace_id = 'pgtap-company-delete'
     and entity_type = 'client'
     and entity_id = 'pgtap-delete-client'),
  0,
  'the deleted company was removed'
);
select is(
  (select count(*)::integer from public.aitask_entities
   where workspace_id = 'pgtap-company-delete'
     and entity_id in ('delete-assigned-task', 'delete-published-cycle', 'delete-published-price')),
  0,
  'the cascade removes the published month, its frozen pricing snapshot, and the company task'
);

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000916', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select is(
  (public.aitask_execute_command(
    'pgtap-company-delete', gen_random_uuid(), 'client.delete',
    jsonb_build_array(jsonb_build_object(
      'kind', 'entity', 'action', 'delete', 'entityType', 'client', 'entityId', 'pgtap-keep-client',
      'expectedVersion', (select version from public.aitask_entities where workspace_id = 'pgtap-company-delete' and entity_type = 'client' and entity_id = 'pgtap-keep-client')
    ))
  ) ->> 'ok')::boolean,
  false,
  'ordinary Staff without Delete companies cannot delete a company'
);

reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', '', true);

select * from finish();
rollback;
