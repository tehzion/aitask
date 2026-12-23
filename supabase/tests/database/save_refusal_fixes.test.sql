begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

-- 1. A refused save names the rule. 2. A company rename reaches tasks in closed
-- projects. 3. An HOD can correct the text of their own month comment. 4. A
-- project stays editable after a team member leaves, is suspended or changes role.
insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000009601','authenticated','authenticated','srf-pm@aitask.local','',now(),'{}','{}',now(),now()),
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000009602','authenticated','authenticated','srf-staff@aitask.local','',now(),'{}','{}',now(),now()),
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000009603','authenticated','authenticated','srf-hod@aitask.local','',now(),'{}','{}',now(),now());
insert into public.aitask_workspaces(id,name) values ('pgtap-srf','Save refusals');
insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,department,departments) values
('srf-pm','pgtap-srf','00000000-0000-0000-0000-000000009601','PM','srf-pm@aitask.local','Project Manager','Management','{}'),
('srf-staff','pgtap-srf','00000000-0000-0000-0000-000000009602','Staff','srf-staff@aitask.local','Staff','Designer',array['Designer']),
('srf-hod','pgtap-srf','00000000-0000-0000-0000-000000009603','HOD','srf-hod@aitask.local','HOD','Designer',array['Designer']);
insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
('pgtap-srf','client','srf-client','{"id":"srf-client","clientName":"Old Co","createdBy":"srf-pm"}'),
('pgtap-srf','project','srf-open','{"id":"srf-open","clientId":"srf-client","clientName":"Old Co","projectName":"Open","services":["Design"],"createdBy":"srf-pm","projectManagerIds":["srf-pm"],"hodMemberIds":["srf-hod"],"staffMemberIds":["srf-staff"]}'),
('pgtap-srf','project','srf-closed','{"id":"srf-closed","clientId":"srf-client","clientName":"Old Co","projectName":"Closed","services":["Design"],"createdBy":"srf-pm","projectManagerIds":["srf-pm"],"hodMemberIds":[],"staffMemberIds":[],"status":"Closed"}'),
('pgtap-srf','service_cycle','srf-month','{"id":"srf-month","clientId":"srf-client","clientName":"Old Co","status":"Published","publishedAt":"2099-01-01T00:00:00Z","periodStart":"2099-01-01","periodEnd":"2099-01-31"}'),
('pgtap-srf','task','srf-open-task','{"id":"srf-open-task","title":"Open work","clientName":"Old Co","clientId":"srf-client","projectId":"srf-open","projectName":"Open","department":"Designer","assignedTo":"srf-hod","createdBy":"srf-pm","status":"Pending","isCompleted":false,"visibility":"internal","serviceCycleId":"srf-month"}'),
('pgtap-srf','task','srf-staff-task','{"id":"srf-staff-task","title":"Staff work","clientName":"Old Co","clientId":"srf-client","projectId":"srf-open","projectName":"Open","department":"Designer","assignedTo":"srf-staff","createdBy":"srf-pm","status":"Pending","isCompleted":false,"visibility":"internal","serviceCycleId":"srf-month"}'),
('pgtap-srf','task','srf-closed-task','{"id":"srf-closed-task","title":"Finished work","clientName":"Old Co","clientId":"srf-client","projectId":"srf-closed","projectName":"Closed","department":"Designer","assignedTo":"srf-staff","createdBy":"srf-pm","status":"Completed","isCompleted":true,"visibility":"internal","dateChangeReason":"kept by the server only"}'),
('pgtap-srf','cycle_comment','srf-hod-note','{"id":"srf-hod-note","clientId":"srf-client","clientName":"Old Co","cycleId":"srf-month","userId":"srf-hod","text":"Frist draft","visibility":"internal","attachments":[]}'),
('pgtap-srf','cycle_comment','srf-pm-note','{"id":"srf-pm-note","clientId":"srf-client","clientName":"Old Co","cycleId":"srf-month","userId":"srf-pm","text":"PM note","visibility":"internal","attachments":[]}'),
('pgtap-srf','cycle_comment','srf-staff-note','{"id":"srf-staff-note","clientId":"srf-client","clientName":"Old Co","cycleId":"srf-month","userId":"srf-staff","text":"Staff note","visibility":"internal","attachments":[]}');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;
-- Reads as the owner so the operation always carries the stored version.
create function pg_temp.op(p_type text, p_id text, p_patch jsonb, p_drop text default '') returns jsonb language sql security definer as $$
  select jsonb_build_object('kind','entity','action','update','entityType',entity_type,'entityId',entity_id,'parentId',parent_id,
    'expectedVersion',version,'data',(data - p_drop) || p_patch)
  from public.aitask_entities where workspace_id='pgtap-srf' and entity_type=p_type and entity_id=p_id;
$$;
create function pg_temp.save(p_type text, p_ops jsonb) returns jsonb language sql as $$
  select public.aitask_execute_command('pgtap-srf', gen_random_uuid(), p_type, p_ops, null);
$$;
create function pg_temp.save_note(p_id text, p_patch jsonb) returns jsonb language sql as $$
  select public.aitask_execute_service_command('pgtap-srf', gen_random_uuid(), 'cycle_comment.manage', jsonb_build_array(pg_temp.op('cycle_comment', p_id, p_patch)), null);
$$;
create function pg_temp.stored(p_id text, p_key text) returns text language sql security definer as $$
  select data->>p_key from public.aitask_entities where workspace_id='pgtap-srf' and entity_id=p_id;
$$;

select pg_temp.act_as('00000000-0000-0000-0000-000000009601');
set local role authenticated;

create temp table refused as select pg_temp.save('task.update', jsonb_build_array(pg_temp.op('task','srf-closed-task','{"title":"Changed"}'))) r;
select is((select r->>'code' from refused),'VALIDATION','work in a closed project still cannot be edited');
select is((select r->>'error' from refused),'Reopen the closed project before modifying its tasks.','the refusal names the rule');
select is((pg_temp.save('project.update', jsonb_build_array(pg_temp.op('project','srf-open','{"staffMemberIds":["nobody"]}'))))->>'error',
  'Project staff assignments must reference active Staff accounts.','a refused project save names the rule too');
select is((pg_temp.save('project.update', jsonb_build_array(pg_temp.op('project','srf-open','{"requireClearClosureChecklist":"maybe"}'))))->>'error',
  'The closure requirement must be true or false.','a refused field value is named');

-- Only the name may ride on a rename.
create temp table sneaky as select pg_temp.save('workspace.patch', jsonb_build_array(
  pg_temp.op('client','srf-client','{"clientName":"New Co"}'),
  pg_temp.op('task','srf-closed-task','{"clientName":"New Co","title":"Changed"}'))) r;
select is((select r->>'ok' from sneaky),'false','a rename cannot carry another edit into a closed project');
select is(pg_temp.stored('srf-client','clientName'),'Old Co','and nothing of that save is kept');
select is((pg_temp.save('task.update', jsonb_build_array(pg_temp.op('task','srf-closed-task','{"clientName":"New Co"}'))))->>'ok','false',
  'without the company rename the closed task keeps its company name');
select is((pg_temp.save('workspace.patch', jsonb_build_array(
  pg_temp.op('client','srf-client','{"clientName":"New Co"}'),
  pg_temp.op('task','srf-closed-task','{"clientName":"Third Co"}'))))->>'ok','false','the closed task can only take the new company name');

create temp table renamed as select pg_temp.save('workspace.patch', jsonb_build_array(
  pg_temp.op('client','srf-client','{"clientName":"New Co"}'),
  pg_temp.op('project','srf-open','{"clientName":"New Co"}'),
  pg_temp.op('project','srf-closed','{"clientName":"New Co"}'),
  pg_temp.op('task','srf-open-task','{"clientName":"New Co"}'),
  pg_temp.op('task','srf-staff-task','{"clientName":"New Co"}'),
  -- The app does not know every stored field, so it leaves some out.
  pg_temp.op('task','srf-closed-task','{"clientName":"New Co"}','dateChangeReason'))) r;
select is((select r->>'ok' from renamed),'true','a PM renames a company that has a closed project with tasks');
select is(pg_temp.stored('srf-client','clientName'),'New Co','the company has its new name');
select is(pg_temp.stored('srf-closed-task','clientName'),'New Co','so does the finished task');
select is(pg_temp.stored('srf-closed-task','title'),'Finished work','the finished task keeps its content');
select is(pg_temp.stored('srf-closed-task','dateChangeReason'),'kept by the server only','fields the app left out are kept');
select is(pg_temp.stored('srf-closed','status'),'Closed','the project stays closed');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000009603');
set local role authenticated;
select is((pg_temp.save_note('srf-hod-note','{"text":"First draft"}'))->>'ok','true','an HOD corrects the text of their own month comment');
select is(pg_temp.stored('srf-hod-note','text'),'First draft','the correction is stored');
select is((pg_temp.save_note('srf-hod-note','{"text":"  "}'))->>'ok','false','the text cannot be emptied');
select is((pg_temp.save_note('srf-hod-note','{"visibility":"client-visible"}'))->>'ok','false','who can see the comment stays fixed');
select is((pg_temp.save_note('srf-pm-note','{"text":"Changed"}'))->>'ok','false','an HOD cannot rewrite someone else''s comment');
select is((pg_temp.save_note('srf-hod-note','{"userId":"srf-pm"}'))->>'ok','false','an HOD cannot hand their comment to someone else');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000009602');
set local role authenticated;
select is((pg_temp.save_note('srf-staff-note','{"text":"Changed"}'))->>'ok','false','Staff still cannot rewrite a month comment');
select is((pg_temp.save_note('srf-staff-note',('{"attachments":[],"updatedAt":"2099-01-02T00:00:00Z"}')::jsonb))->>'ok','true','Staff can still save their own comment''s attachments');
reset role;
-- The Staff member becomes an HOD, the HOD is suspended.
select set_config('request.jwt.claims','',true), set_config('request.jwt.claim.sub','',true), set_config('request.jwt.claim.role','',true);
update public.aitask_members set role='HOD' where workspace_id='pgtap-srf' and id='srf-staff';
update auth.users set banned_until=now()+interval '1 year' where id='00000000-0000-0000-0000-000000009603';
select pg_temp.act_as('00000000-0000-0000-0000-000000009601');
set local role authenticated;
select is((pg_temp.save('project.update', jsonb_build_array(pg_temp.op('project','srf-open','{"deadline":"2099-02-01"}'))))->>'ok','true',
  'a project can be saved after a team member changed role and another was suspended');
select is((pg_temp.save('project.update', jsonb_build_array(pg_temp.op('project','srf-open','{"status":"Completed"}'))))->>'ok','true','and completed');
select is((pg_temp.save('project.update', jsonb_build_array(pg_temp.op('project','srf-open','{"staffMemberIds":["srf-staff","srf-hod"]}'))))->>'ok','false',
  'someone who is not active Staff still cannot be added');
select is((pg_temp.save('project.update', jsonb_build_array(pg_temp.op('project','srf-closed','{"staffMemberIds":["srf-staff"]}'))))->>'ok','false',
  'a former Staff member cannot be added to another project');
select is((pg_temp.save('project.update', jsonb_build_array(pg_temp.op('project','srf-closed','{"hodMemberIds":["srf-hod"]}'))))->>'ok','false',
  'a suspended HOD cannot be added to another project');
select is((pg_temp.save('project.update', jsonb_build_array(pg_temp.op('project','srf-open','{"staffMemberIds":[],"hodMemberIds":[]}'))))->>'ok','true','the old seats can be cleared');
select is((pg_temp.save('project.update', jsonb_build_array(pg_temp.op('project','srf-open','{"staffMemberIds":["srf-staff"]}'))))->>'ok','false','and not taken back');
select is((pg_temp.save('project.update', jsonb_build_array(pg_temp.op('project','srf-open','{"staffMemberIds":"srf-staff"}'))))->>'ok','false','a team that is not a list is refused');
reset role;
select * from finish();
rollback;
