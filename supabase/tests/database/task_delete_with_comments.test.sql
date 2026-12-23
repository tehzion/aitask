begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- A PM can delete their task even when someone else commented on it
-- (refused saves on 16 Dec 2026), but still cannot delete that comment alone.
insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000009501','authenticated','authenticated','tdc-pm@aitask.local','',now(),'{}','{}',now(),now()),
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000009502','authenticated','authenticated','tdc-staff@aitask.local','',now(),'{}','{}',now(),now());
insert into public.aitask_workspaces(id,name) values ('pgtap-tdc','Task delete comments'),('pgtap-tdc-other','Other');
insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,department,departments) values
('tdc-pm','pgtap-tdc','00000000-0000-0000-0000-000000009501','PM','tdc-pm@aitask.local','Project Manager','Management','{}'),
('tdc-staff','pgtap-tdc','00000000-0000-0000-0000-000000009502','Staff','tdc-staff@aitask.local','Staff','Designer',array['Designer']);
insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
('pgtap-tdc','client','tdc-client','{"id":"tdc-client","clientName":"Tdc Co","createdBy":"tdc-pm"}'),
('pgtap-tdc','task','tdc-task','{"id":"tdc-task","title":"Old work","clientName":"Tdc Co","clientId":"tdc-client","department":"Designer","assignedTo":"tdc-staff","createdBy":"tdc-pm","status":"Completed","isCompleted":true}'),
('pgtap-tdc','task','tdc-keep','{"id":"tdc-keep","title":"Other work","clientName":"Tdc Co","clientId":"tdc-client","department":"Designer","assignedTo":"tdc-staff","createdBy":"tdc-pm","status":"Pending","isCompleted":false}');
insert into public.aitask_entities(workspace_id,entity_type,entity_id,parent_id,data) values
('pgtap-tdc','comment','tdc-c1','tdc-task','{"id":"tdc-c1","taskId":"tdc-task","userId":"tdc-staff","text":"Staff note"}'),
('pgtap-tdc','comment','tdc-c2','tdc-task','{"id":"tdc-c2","taskId":"tdc-task","userId":"tdc-pm","text":"PM note"}'),
('pgtap-tdc','approval','tdc-a1','tdc-task','{"id":"tdc-a1","taskId":"tdc-task","userId":"tdc-staff","status":"Approved"}'),
('pgtap-tdc','comment','tdc-c3','tdc-keep','{"id":"tdc-c3","taskId":"tdc-keep","userId":"tdc-staff","text":"Stays"}'),
('pgtap-tdc-other','comment','tdc-c9','tdc-task','{"id":"tdc-c9","taskId":"tdc-task","userId":"tdc-staff","text":"Other workspace"}');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;
create function pg_temp.remove_entity(p_type text, p_id text, p_command text) returns jsonb language sql as $$
  select public.aitask_execute_command('pgtap-tdc', gen_random_uuid(), p_command, jsonb_build_array(
    jsonb_build_object('kind','entity','action','delete','entityType',p_type,'entityId',p_id,'expectedVersion',1)));
$$;

select pg_temp.act_as('00000000-0000-0000-0000-000000009501');
set local role authenticated;
select is(pg_temp.remove_entity('comment','tdc-c1','workspace.patch')->>'code','FORBIDDEN','a PM still cannot delete someone else''s comment on its own');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000009502');
set local role authenticated;
select is(pg_temp.remove_entity('task','tdc-task','task.delete')->>'ok','false','Staff still cannot delete the PM''s completed task');
reset role;
select is((select count(*)::int from public.aitask_entities where workspace_id='pgtap-tdc' and parent_id='tdc-task'),3,'a refused deletion removes no comment');

select pg_temp.act_as('00000000-0000-0000-0000-000000009501');
set local role authenticated;
select is(pg_temp.remove_entity('task','tdc-task','task.delete')->>'ok','true','the PM deletes a task that holds a Staff comment');
reset role;
select is((select count(*)::int from public.aitask_entities where workspace_id='pgtap-tdc' and entity_id='tdc-task'),0,'the task is gone');
select is((select count(*)::int from public.aitask_entities where workspace_id='pgtap-tdc' and parent_id='tdc-task'),0,'its comments and decisions go with it');
select is((select count(*)::int from public.aitask_entities where workspace_id='pgtap-tdc' and entity_id='tdc-c3'),1,'comments on other tasks stay');
select is((select count(*)::int from public.aitask_entities where workspace_id='pgtap-tdc-other' and entity_id='tdc-c9'),1,'another workspace with the same task id is not touched');
select is((select count(*)::int from public.aitask_entity_history where workspace_id='pgtap-tdc' and action='delete' and entity_type in ('comment','approval')),3,'the removed comments stay in the history');

select ok((select allowed_mime_types @> array['video/mp4','video/webm','video/quicktime'] from storage.buckets where id='client-service-files'),'short videos can be uploaded');
select ok((select not public and file_size_limit=104857600 from storage.buckets where id='client-service-files'),'the bucket stays private with its 100 MB limit');
select ok((select not ('text/html' = any(allowed_mime_types) or 'image/svg+xml' = any(allowed_mime_types)) from storage.buckets where id='client-service-files'),'web pages and SVG files stay refused');
select * from finish();
rollback;
