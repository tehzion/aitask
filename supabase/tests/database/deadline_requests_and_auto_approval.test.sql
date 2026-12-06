begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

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
select set_config('request.jwt.claim.sub','',true);
insert into public.aitask_entities(workspace_id,entity_type,entity_id,parent_id,data) values
('pgtap-ext','task','auto-old',null,'{"id":"auto-old","clientName":"Acme","title":"Old delivery","createdBy":"ext-pm","visibility":"client-visible","status":"Approved","isCompleted":false,"completionPercentage":80,"clientApprovalStatus":"Pending","updatedAt":"2026-11-28T00:00:00.000Z"}'),
('pgtap-ext','task','auto-warn',null,'{"id":"auto-warn","clientName":"Acme","title":"Warn delivery","createdBy":"ext-pm","visibility":"client-visible","status":"Approved","isCompleted":false,"completionPercentage":80,"clientApprovalStatus":"Pending","updatedAt":"2026-12-01T00:00:00.000Z"}'),
('pgtap-ext','task','auto-fresh',null,'{"id":"auto-fresh","clientName":"Acme","title":"Fresh delivery","createdBy":"ext-pm","visibility":"client-visible","status":"Approved","isCompleted":false,"completionPercentage":80,"clientApprovalStatus":"Pending","updatedAt":"2026-12-05T00:00:00.000Z"}'),
('pgtap-ext','task','auto-internal',null,'{"id":"auto-internal","clientName":"Acme","title":"Internal","createdBy":"ext-pm","visibility":"internal","status":"Approved","isCompleted":false,"clientApprovalStatus":"Pending","updatedAt":"2026-11-01T00:00:00.000Z"}'),
('pgtap-ext','task','auto-review',null,'{"id":"auto-review","clientName":"Acme","title":"Internal review","createdBy":"ext-pm","visibility":"client-visible","status":"Waiting Approval","isCompleted":false,"clientApprovalStatus":"Pending","updatedAt":"2026-11-01T00:00:00.000Z"}'),
('pgtap-ext','task','auto-done',null,'{"id":"auto-done","clientName":"Acme","title":"Approved already","createdBy":"ext-pm","visibility":"client-visible","status":"Approved","isCompleted":false,"clientApprovalStatus":"Approved","updatedAt":"2026-11-01T00:00:00.000Z"}');

select is(private.aitask_auto_approve_silent_deliveries('pgtap-ext','2026-12-06T12:00:00Z'::timestamptz),1,'only the delivery waiting 7 days is approved');
select is((select data->>'clientApprovalStatus' from public.aitask_entities where workspace_id='pgtap-ext' and entity_id='auto-old'),'Approved','the silent delivery is approved');
select is((select data->>'status' from public.aitask_entities where workspace_id='pgtap-ext' and entity_id='auto-old'),'Approved','the PM still finalises it');
select is(
  (select data->>'automatic' from public.aitask_entities where workspace_id='pgtap-ext' and entity_type='approval' and parent_id='auto-old'),
  'true', 'the approval is recorded as automatic');
select is(
  (select count(*)::int from public.aitask_entities where workspace_id='pgtap-ext' and entity_type='notification' and parent_id='auto-old' and data->>'targetUserId'='ext-pm'),
  1, 'the PM is told');
select is(
  (select count(*)::int from public.aitask_entities where workspace_id='pgtap-ext' and entity_type='notification' and parent_id='auto-old' and data->>'targetClient'='Acme'),
  1, 'the client is told');
select is(
  (select data->>'message' from public.aitask_entities where workspace_id='pgtap-ext' and entity_type='notification' and parent_id='auto-warn' and data->>'targetClient'='Acme'),
  '"Warn delivery" will be approved automatically on 2026-12-08 unless you reply.', 'the client is warned after 5 days');
select is(
  (select count(*)::int from public.aitask_entities where workspace_id='pgtap-ext' and entity_type='notification' and parent_id='auto-fresh'),
  0, 'a fresh delivery is left alone');
select is(
  (select count(*)::int from public.aitask_entities where workspace_id='pgtap-ext' and entity_id in ('auto-internal','auto-review','auto-done') and data->>'clientApprovalStatus'='Approved'),
  1, 'internal work and work in internal review are never auto-approved');

-- Running again changes nothing and does not warn twice.
select is(private.aitask_auto_approve_silent_deliveries('pgtap-ext','2026-12-06T13:00:00Z'::timestamptz),0,'a second run approves nothing new');
select is(
  (select count(*)::int from public.aitask_entities where workspace_id='pgtap-ext' and entity_type='notification' and parent_id='auto-warn'),
  1, 'the warning is sent once');
select ok(exists (select 1 from cron.job where jobname='aitask-auto-approve-silent-deliveries'),'the hourly job is scheduled');

select * from finish();
rollback;
