begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

insert into auth.users(instance_id,id,aud,role,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000008301','authenticated','authenticated','internal-rev-client@aitask.local','','{}','{}',now(),now());
insert into public.aitask_workspaces(id,name) values ('pgtap-internal-rev','Internal revisions');
insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,client_name,department,departments,permissions)
values ('ir-client','pgtap-internal-rev','00000000-0000-0000-0000-000000008301','Customer','internal-rev-client@aitask.local','Client','Notes Co','Client',array['Client'],'{}');
insert into public.aitask_entities(workspace_id,entity_type,entity_id,parent_id,data) values
('pgtap-internal-rev','client','notes-co',null,'{"id":"notes-co","clientName":"Notes Co"}'),
('pgtap-internal-rev','task','ir-task',null,'{"id":"ir-task","clientId":"notes-co","clientName":"Notes Co","title":"Banner","visibility":"client-visible","status":"In Progress","isCompleted":false,"revisionCount":3,"clientApprovalStatus":"Rejected"}'),
('pgtap-internal-rev','comment','c-flagged','ir-task','{"id":"c-flagged","taskId":"ir-task","userId":"pm","text":"Revision requested: tighten the copy","createdAt":"2026-12-01T01:00:00.000Z","visibility":"internal"}'),
('pgtap-internal-rev','comment','c-legacy','ir-task','{"id":"c-legacy","taskId":"ir-task","userId":"pm","text":"Revision requested: saved before the flag","createdAt":"2026-12-01T02:00:00.000Z"}'),
('pgtap-internal-rev','comment','c-team','ir-task','{"id":"c-team","taskId":"ir-task","userId":"pm","text":"Draft is ready for you","createdAt":"2026-12-01T03:00:00.000Z","visibility":"client-visible"}'),
('pgtap-internal-rev','comment','c-client','ir-task','{"id":"c-client","taskId":"ir-task","userId":"ir-client","text":"Revision requested: my own words","createdAt":"2026-12-01T04:00:00.000Z"}'),
('pgtap-internal-rev','approval','a-ask','ir-task','{"id":"a-ask","taskId":"ir-task","userId":"ir-client","status":"Rejected","note":"Bigger logo","createdAt":"2026-12-01T05:00:00.000Z"}');

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000008301',true);
select set_config('pgtap.portal',public.aitask_read_client_portal('pgtap-internal-rev')::text,true);

select is(
  (select jsonb_agg(item->>'id' order by item->>'createdAt') from jsonb_array_elements(current_setting('pgtap.portal')::jsonb->'taskComments') item),
  '["c-team","c-client"]'::jsonb,
  'the client sees team updates and its own comments, never internal revision notes');
select is(current_setting('pgtap.portal')::jsonb->'tasks'->0->>'revisionCount','1','revisionCount is the client''s own change requests, not internal rounds');
select is(jsonb_array_length(current_setting('pgtap.portal')::jsonb->'tasks'),1,'the task itself stays visible');
select is(jsonb_array_length(current_setting('pgtap.portal')::jsonb->'taskApprovals'),1,'the client''s own decision stays visible');
select * from finish();
rollback;
