begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

-- An HOD reassigns a task, then edits it again before the screen reloads. The
-- app still holds the assignedAt from before the reassignment.
insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-00000000a711','authenticated','authenticated','reedit-hod@aitask.local','',now(),'{}','{}',now(),now()),
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-00000000a712','authenticated','authenticated','reedit-staff@aitask.local','',now(),'{}','{}',now(),now());
insert into public.aitask_workspaces(id,name) values('pgtap-hod-reedit','HOD edit after reassign');
insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,department,departments,permissions) values
('reedit-hod','pgtap-hod-reedit','00000000-0000-0000-0000-00000000a711','HOD','reedit-hod@aitask.local','HOD','Designer',array['Designer'],'{}'),
('reedit-staff','pgtap-hod-reedit','00000000-0000-0000-0000-00000000a712','Staff','reedit-staff@aitask.local','Staff','Designer',array['Designer'],'{}');
insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
('pgtap-hod-reedit','task','reedit-task',jsonb_build_object('id','reedit-task','title','Poster','clientName','Reedit Co','department','Designer',
  'assignedTo','reedit-hod','assignedBy','reedit-staff','assignedAt','2026-12-01T00:00:00.000Z','createdBy','reedit-staff',
  'status','Pending','visibility','internal'));

create function pg_temp.save_task(p_patch jsonb) returns jsonb language sql as $$
  select public.aitask_execute_command('pgtap-hod-reedit',gen_random_uuid(),'task.update',
    jsonb_build_array(jsonb_build_object('kind','entity','action','update','entityType','task','entityId','reedit-task','expectedVersion',version,'data',data || p_patch)))
  from public.aitask_entities where workspace_id='pgtap-hod-reedit' and entity_id='reedit-task';
$$;
create function pg_temp.task_field(p_field text) returns text language sql as $$
  select data ->> p_field from public.aitask_entities where workspace_id='pgtap-hod-reedit' and entity_id='reedit-task';
$$;

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000a711',true);
select set_config('request.jwt.claim.role','authenticated',true);
set local role authenticated;

select is(pg_temp.save_task('{"assignedTo":"reedit-staff"}')->>'ok','true','the HOD reassigns the task');
select isnt(pg_temp.task_field('assignedAt'),'2026-12-01T00:00:00.000Z','the database stamps the new assignment time');
select set_config('pgtap.stamped',pg_temp.task_field('assignedAt'),true);

select is(pg_temp.save_task('{"notes":"Use the new logo","assignedAt":"2026-12-01T00:00:00.000Z"}')->>'ok','true',
  'the HOD can edit it again while the app still holds the earlier time');
select is(pg_temp.task_field('notes'),'Use the new logo','the edit is saved');
select is(pg_temp.task_field('assignedAt'),current_setting('pgtap.stamped'),'the stored assignment time is not rewritten');

select is(pg_temp.save_task('{"assignedBy":"reedit-staff"}')->>'ok','false','who assigned the task still cannot be rewritten');
select is(pg_temp.save_task('{"clientName":"Another Co"}')->>'ok','false','the company still cannot be changed');

reset role;
select * from finish();
rollback;
