begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

-- A client login sees only what was meant for it: no unmarked or team notes,
-- no staff ids, no team approval notes, and no plan field we did not list
-- (24 Dec 2026).
insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000c401', 'authenticated', 'authenticated', 'cpp-one@aitask.local', '{}', '{}');
insert into public.aitask_workspaces(id, name) values ('pgtap-portal-privacy', 'Portal privacy');
insert into public.aitask_entities(workspace_id, entity_type, entity_id, data) values
  ('pgtap-portal-privacy', 'client', 'CL', '{"id":"CL","clientName":"Acme","phone":"0123456789"}');
insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, client_name, department, departments, permissions) values
  ('cpp-one', 'pgtap-portal-privacy', '00000000-0000-0000-0000-00000000c401', 'Customer', 'cpp-one@aitask.local', 'Client', 'Acme', 'Client', '{Client}', '{}'),
  ('cpp-two', 'pgtap-portal-privacy', null, 'Colleague', 'cpp-two@aitask.local', 'Client', 'Acme', 'Client', '{Client}', '{}');

-- Direct rows, so the test does not depend on how plans are activated.
set local session_replication_role = replica;
insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, client_id, client_key, cycle_id, period_start, data)
select 'pgtap-portal-privacy', kind, id, parent, 'CL', 'acme', cycle, case when kind = 'service_cycle' then date '2026-12-01' end, data::jsonb from (values
  ('client_plan', 'P', null, null, '{"id":"P","clientId":"CL","clientName":"Acme","name":"Plan","status":"Active","createdBy":"staff-secret","discountType":"fixed","discountValue":5,"internalMargin":"field-secret","serviceItems":[{"id":"S2","name":"Second","quantity":2,"unit":"post","platforms":["FB"],"unitPriceMinor":9900,"notes":"field-secret"},{"id":"S1","name":"First","quantity":1,"unit":"post"}]}'),
  ('service_cycle', 'CY', null, 'CY', '{"id":"CY","planId":"P","clientId":"CL","clientName":"Acme","status":"Published","periodStart":"2026-12-01","periodEnd":"2026-12-31","addonSnapshots":[{"a":"field-secret"}],"internalMargin":"field-secret","serviceItems":[]}'),
  ('deliverable', 'D', null, 'CY', '{"id":"D","clientId":"CL","clientName":"Acme","planId":"P","cycleId":"CY","title":"Post","status":"Delivered","attachments":[{"id":"F","bucket":"client-service-files","path":"a/b","fileName":"b.png","uploadedBy":"staff-secret"}]}'),
  ('cycle_comment', 'CC', null, 'CY', '{"id":"CC","clientId":"CL","clientName":"Acme","cycleId":"CY","userId":"staff-secret","text":"Month update","visibility":"client-visible","attachments":[]}'),
  ('task', 'T', null, null, '{"id":"T","clientId":"CL","clientName":"Acme","title":"Banner","visibility":"client-visible","status":"Completed","isCompleted":true,"assignedTo":"staff-secret","outputAttachments":[{"id":"F2","bucket":"client-service-files","path":"a/c","fileName":"c.png","uploadedBy":"staff-secret"}]}'),
  ('comment', 'c-sent', 'T', null, '{"id":"c-sent","taskId":"T","userId":"staff-secret","text":"For you","visibility":"client-visible","createdAt":"2026-12-01T01:00:00Z"}'),
  ('comment', 'c-unmarked', 'T', null, '{"id":"c-unmarked","taskId":"T","userId":"staff-secret","text":"note-secret","createdAt":"2026-12-01T02:00:00Z"}'),
  ('comment', 'c-team', 'T', null, '{"id":"c-team","taskId":"T","userId":"staff-secret","text":"note-secret","visibility":"internal","createdAt":"2026-12-01T03:00:00Z"}'),
  ('comment', 'c-mine', 'T', null, '{"id":"c-mine","taskId":"T","userId":"cpp-one","text":"Mine","createdAt":"2026-12-01T04:00:00Z"}'),
  ('comment', 'c-colleague', 'T', null, '{"id":"c-colleague","taskId":"T","userId":"cpp-two","text":"Ours","createdAt":"2026-12-01T05:00:00Z"}'),
  ('approval', 'a-team', 'T', null, '{"id":"a-team","taskId":"T","userId":"staff-secret","status":"Approved","note":"note-secret","recordedForClient":true,"createdAt":"2026-12-01T06:00:00Z"}'),
  ('approval', 'a-mine', 'T', null, '{"id":"a-mine","taskId":"T","userId":"cpp-one","status":"Rejected","note":"Bigger logo","createdAt":"2026-12-01T05:30:00Z"}')
) rows(kind, id, parent, cycle, data);
set local session_replication_role = origin;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000c401","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000c401', true);
set local role authenticated;
select set_config('pgtap.portal', public.aitask_read_client_portal('pgtap-portal-privacy')::text, true);
reset role;
create function pg_temp.portal(p_part text) returns jsonb language sql as $$ select current_setting('pgtap.portal')::jsonb -> p_part $$;

select ok(current_setting('pgtap.portal') !~ 'staff-secret', 'No staff id reaches the client anywhere');
select ok(current_setting('pgtap.portal') !~ 'note-secret', 'No unmarked, team or team approval note reaches the client');
select ok(current_setting('pgtap.portal') !~ 'field-secret|unitPriceMinor|discount', 'No price, discount or unlisted plan field reaches the client');
select is((select jsonb_agg(item->>'id' order by item->>'createdAt') from jsonb_array_elements(pg_temp.portal('taskComments')) item),
  '["c-sent","c-mine","c-colleague"]'::jsonb, 'The client reads messages sent to them and their own company''s words');
select is((select jsonb_agg(item->>'userId' order by item->>'createdAt') from jsonb_array_elements(pg_temp.portal('taskComments')) item),
  '["agency","cpp-one","cpp-two"]'::jsonb, 'Only client logins keep their id');
select ok((select bool_and(item->>'visibility' = 'client-visible') from jsonb_array_elements(pg_temp.portal('taskComments')) item), 'Every comment sent is marked for the client');
select is((select jsonb_object_agg(item->>'id', coalesce(item->>'note', '-')) from jsonb_array_elements(pg_temp.portal('taskApprovals')) item),
  '{"a-team":"-","a-mine":"Bigger logo"}'::jsonb, 'Both decisions stay, with only the client''s own note');
select is(pg_temp.portal('tasks')->0->>'revisionCount', '1', 'The revision count is unchanged');
select is(pg_temp.portal('tasks')->0->'outputAttachments'->0, '{"id":"F2","bucket":"client-service-files","path":"a/c","fileName":"c.png","uploadedBy":""}'::jsonb, 'A finished file can still be opened');
select is(pg_temp.portal('deliverables')->0->'attachments'->0->>'path', 'a/b', 'A delivery file can still be opened');
select is(pg_temp.portal('clientPlans')->0->'serviceItems', '[{"id":"S2","name":"Second","quantity":2,"unit":"post","platforms":["FB"]},{"id":"S1","name":"First","quantity":1,"unit":"post"}]'::jsonb, 'Services keep their order and public details');
select is(pg_temp.portal('serviceCycles')->0->>'periodEnd', '2026-12-31', 'The month keeps its dates');
select is(pg_temp.portal('serviceCycles')->0->'serviceItems', '[]'::jsonb, 'A month with no services stays a list');
select is(pg_temp.portal('cycleComments')->0->>'userId', 'agency', 'A month update does not say who wrote it');
select is(pg_temp.portal('cycleComments')->0->'attachments', '[]'::jsonb, 'A month update always has a file list');
select is(private.aitask_client_attachments(null), null, 'No files stays no files');
select ok(not has_function_privilege('authenticated', 'private.aitask_client_visible_author(text,text,text)', 'execute'), 'Members cannot call the helper directly');

select * from finish();
rollback;
