begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

insert into auth.users(instance_id,id,aud,role,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000008401','authenticated','authenticated','ext-client@aitask.local','','{}','{}',now(),now()),
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000008402','authenticated','authenticated','ext-other-client@aitask.local','','{}','{}',now(),now()),
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000008403','authenticated','authenticated','ext-pm@aitask.local','','{}','{}',now(),now());
insert into public.aitask_workspaces(id,name,reminder_timezone) values ('pgtap-ext','Extensions','Asia/Kuala_Lumpur');
insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,client_name,department,departments,permissions) values
('ext-client','pgtap-ext','00000000-0000-0000-0000-000000008401','Acme Buyer','ext-client@aitask.local','Client','Acme','Client',array['Client'],'{}'),
('ext-other','pgtap-ext','00000000-0000-0000-0000-000000008402','Other Buyer','ext-other-client@aitask.local','Client','Other Co','Client',array['Client'],'{}'),
('ext-pm','pgtap-ext','00000000-0000-0000-0000-000000008403','PM Ext','ext-pm@aitask.local','Project Manager',null,'Management',array['Management'],'{}');
insert into public.aitask_entities(workspace_id,entity_type,entity_id,parent_id,data) values
('pgtap-ext','client','acme',null,'{"id":"acme","clientName":"Acme","createdBy":"ext-pm"}'),
('pgtap-ext','task','ext-task',null,'{"id":"ext-task","clientName":"Acme","title":"Poster","createdBy":"ext-pm","visibility":"client-visible","status":"In Progress","isCompleted":false,"dueDate":"2026-12-10","clientApprovalStatus":"Pending","extensionRequest":{"proposedDueDate":"2026-12-15","fromDueDate":"2026-12-10","reason":"Waiting for photos","requestedBy":"ext-pm","requestedAt":"2026-12-05T01:00:00.000Z","status":"pending"}}'),
('pgtap-ext','task','ext-task-2',null,'{"id":"ext-task-2","clientName":"Acme","title":"Flyer","createdBy":"ext-pm","visibility":"client-visible","status":"In Progress","isCompleted":false,"dueDate":"2026-12-12","clientApprovalStatus":"Pending","extensionRequest":{"proposedDueDate":"2026-12-20","fromDueDate":"2026-12-12","reason":"Printer delay","requestedBy":"ext-pm","requestedAt":"2026-12-05T01:00:00.000Z","status":"pending"}}');

-- The client portal shows the request without who asked.
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000008401',true);
select set_config('pgtap.portal',public.aitask_read_client_portal('pgtap-ext')::text,true);
select is(
  (select item->'extensionRequest'->>'proposedDueDate' from jsonb_array_elements(current_setting('pgtap.portal')::jsonb->'tasks') item where item->>'id'='ext-task'),
  '2026-12-15', 'the client sees the proposed date');
select ok(
  not exists (select 1 from jsonb_array_elements(current_setting('pgtap.portal')::jsonb->'tasks') item where item->'extensionRequest' ? 'requestedBy'),
  'the client does not see who asked');

-- Another company and team members cannot answer.
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000008402',true);
select throws_ok($$select public.aitask_client_decide_extension('pgtap-ext','ext-task',true)$$, '42501', null, 'another company cannot answer');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000008403',true);
select throws_ok($$select public.aitask_client_decide_extension('pgtap-ext','ext-task',true)$$, '42501', null, 'a PM cannot answer for the client');

-- Accepting moves the date and tells the PM.
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000008401',true);
select is(public.aitask_client_decide_extension('pgtap-ext','ext-task',true)->>'dueDate','2026-12-15','accepting returns the new date');
select is((select data->>'dueDate' from public.aitask_entities where workspace_id='pgtap-ext' and entity_id='ext-task'),'2026-12-15','the due date moved');
select is((select data->'dateChange'->>'from' from public.aitask_entities where workspace_id='pgtap-ext' and entity_id='ext-task'),'2026-12-10','the move is recorded for the client');
select is((select data->'extensionRequest'->>'status' from public.aitask_entities where workspace_id='pgtap-ext' and entity_id='ext-task'),'accepted','the request is marked accepted');
select is(
  (select count(*)::int from public.aitask_entities where workspace_id='pgtap-ext' and entity_type='notification' and data->>'targetUserId'='ext-pm' and data->>'title'='New date accepted'),
  1, 'the PM who asked is told');
select throws_ok($$select public.aitask_client_decide_extension('pgtap-ext','ext-task',false)$$, '23514', null, 'an answered request cannot be answered again');

-- Declining keeps the date.
select is(public.aitask_client_decide_extension('pgtap-ext','ext-task-2',false)->>'status','declined','declining is recorded');
select is((select data->>'dueDate' from public.aitask_entities where workspace_id='pgtap-ext' and entity_id='ext-task-2'),'2026-12-12','declining keeps the date');

insert into public.aitask_entities(workspace_id,entity_type,entity_id,parent_id,data) values
('pgtap-ext','task','ext-stale',null,'{"id":"ext-stale","clientName":"Acme","title":"Stale","createdBy":"ext-pm","visibility":"client-visible","status":"In Progress","isCompleted":false,"dueDate":"2026-12-25","clientApprovalStatus":"Pending","extensionRequest":{"proposedDueDate":"2026-12-15","fromDueDate":"2026-12-10","reason":"Old","requestedBy":"ext-pm","requestedAt":"2026-12-05T01:00:00.000Z","status":"pending"}}');
select throws_ok($$select public.aitask_client_decide_extension('pgtap-ext','ext-stale',true)$$, '23514', null, 'a request made before the team moved the date cannot be accepted');

-- Automatic approval.
-- Deliveries are never approved automatically: the PM records the approval.
select is(to_regproc('private.aitask_auto_approve_silent_deliveries'), null, 'there is no automatic approval');
select ok(not exists (select 1 from cron.job where jobname='aitask-auto-approve-silent-deliveries'),'no job approves deliveries on its own');

select * from finish();
rollback;
