begin;
create extension if not exists pgtap with schema extensions;

-- One list of examples for the app and the database. This test runs each one
-- against the real save command; src/lib/taskActionParity.test.ts reads the same
-- block from this file and asks the app's rules. Change a rule here first: the
-- side that was forgotten then fails.
--
-- "can" is what a person may do to a task by changing its status.
create temp table shared(cases jsonb);
insert into shared values ($cases$
{
  "members": [
    {"id": "tap-pm", "role": "Project Manager", "departments": ["Management"]},
    {"id": "tap-pm-other", "role": "Project Manager", "departments": ["Management"]},
    {"id": "tap-hod", "role": "HOD", "departments": ["Designer"]},
    {"id": "tap-hod-named", "role": "HOD", "departments": ["Designer"]},
    {"id": "tap-hod-outside", "role": "HOD", "departments": ["Designer"]},
    {"id": "tap-staff", "role": "Staff", "departments": ["Designer"]},
    {"id": "tap-staff-two", "role": "Staff", "departments": ["Designer"]}
  ],
  "tasks": [
    {"id": "tap-hod-own-none", "assignedTo": "tap-hod", "responsibleHodId": "tap-hod", "approvalMode": "none", "status": "In Progress"},
    {"id": "tap-hod-own-review", "assignedTo": "tap-hod", "responsibleHodId": "tap-hod", "approvalMode": "pm", "status": "In Progress"},
    {"id": "tap-staff-none", "assignedTo": "tap-staff", "approvalMode": "none", "status": "In Progress"},
    {"id": "tap-staff-review", "assignedTo": "tap-staff", "approvalMode": "pm", "status": "In Progress"},
    {"id": "tap-other-none", "assignedTo": "tap-pm-other", "approvalMode": "none", "status": "In Progress"},
    {"id": "tap-other-review", "assignedTo": "tap-pm-other", "approvalMode": "pm", "status": "In Progress"},
    {"id": "tap-other-approved", "assignedTo": "tap-pm-other", "approvalMode": "pm", "status": "Approved"},
    {"id": "tap-staff-approved", "assignedTo": "tap-staff", "approvalMode": "pm", "status": "Approved"},
    {"id": "tap-named-submitted", "assignedTo": "tap-staff", "responsibleHodId": "tap-hod-named", "approvalMode": "hod", "status": "Waiting Approval"},
    {"id": "tap-named-pm-review", "assignedTo": "tap-staff", "responsibleHodId": "tap-hod-named", "approvalMode": "pm", "status": "Waiting Approval"},
    {"id": "tap-named-own", "assignedTo": "tap-hod-named", "responsibleHodId": "tap-hod-named", "approvalMode": "hod", "status": "Waiting Approval"},
    {"id": "tap-unnamed-submitted", "assignedTo": "tap-staff", "approvalMode": "hod", "status": "Waiting Approval"}
  ],
  "examples": [
    {"who": "tap-hod", "task": "tap-hod-own-none", "to": "Completed", "can": true, "why": "an HOD completes their own task when no review is needed"},
    {"who": "tap-hod", "task": "tap-hod-own-none", "to": "Waiting Approval", "can": false, "why": "there is no review to send it to"},
    {"who": "tap-hod", "task": "tap-hod-own-review", "to": "Completed", "can": false, "why": "an HOD cannot skip a review that is needed"},
    {"who": "tap-hod", "task": "tap-hod-own-review", "to": "Waiting Approval", "can": true, "why": "an HOD sends their own task for review"},
    {"who": "tap-hod", "task": "tap-staff-none", "to": "Completed", "can": false, "why": "an HOD does not complete work assigned to someone else"},
    {"who": "tap-staff", "task": "tap-staff-none", "to": "Completed", "can": true, "why": "Staff complete their own task when no review is needed"},
    {"who": "tap-staff", "task": "tap-staff-review", "to": "Completed", "can": false, "why": "Staff cannot skip a review that is needed"},
    {"who": "tap-staff", "task": "tap-staff-review", "to": "Waiting Approval", "can": true, "why": "Staff send their own task for review"},
    {"who": "tap-staff-two", "task": "tap-staff-none", "to": "Completed", "can": false, "why": "Staff do not complete another person's task"},
    {"who": "tap-pm-other", "task": "tap-other-none", "to": "Completed", "can": true, "why": "a PM completes an assigned task in another PM's project when no review is needed"},
    {"who": "tap-pm-other", "task": "tap-other-review", "to": "Completed", "can": false, "why": "an assigned PM cannot skip a review that is needed"},
    {"who": "tap-pm-other", "task": "tap-other-review", "to": "Waiting Approval", "can": true, "why": "an assigned PM sends the task for review"},
    {"who": "tap-pm-other", "task": "tap-other-approved", "to": "Completed", "can": true, "why": "an assigned PM completes the task once it is approved"},
    {"who": "tap-pm-other", "task": "tap-staff-approved", "to": "Completed", "can": false, "why": "a PM does not complete unassigned work in another PM's project"},
    {"who": "tap-pm", "task": "tap-staff-approved", "to": "Completed", "can": true, "why": "the project's PM completes approved work"},
    {"who": "tap-pm", "task": "tap-staff-review", "to": "Completed", "can": false, "why": "the project's PM cannot skip a review that is needed"},
    {"who": "tap-hod-named", "task": "tap-named-submitted", "to": "Approved", "can": true, "why": "an HOD named on the task approves it without being in the project's HOD list"},
    {"who": "tap-hod-named", "task": "tap-named-submitted", "to": "Revision", "can": true, "why": "an HOD named on the task returns it for revision"},
    {"who": "tap-hod-named", "task": "tap-named-pm-review", "to": "Approved", "can": false, "why": "an HOD does not approve a task that the PM reviews"},
    {"who": "tap-hod-named", "task": "tap-named-own", "to": "Approved", "can": false, "why": "an HOD does not approve their own work"},
    {"who": "tap-hod-named", "task": "tap-unnamed-submitted", "to": "Approved", "can": false, "why": "being named on one task gives no approval on another"},
    {"who": "tap-hod-outside", "task": "tap-named-submitted", "to": "Approved", "can": false, "why": "an HOD who is neither named nor in the HOD list does not approve"},
    {"who": "tap-hod", "task": "tap-unnamed-submitted", "to": "Approved", "can": true, "why": "an HOD in the project's HOD list approves department work"}
  ],
  "projects": [
    {"who": "tap-hod", "can": true, "why": "an HOD in the project's HOD list opens the project"},
    {"who": "tap-hod-named", "can": true, "why": "an HOD named on a task opens its project"},
    {"who": "tap-hod-outside", "can": false, "why": "an HOD with no task and not in the HOD list does not open the project"},
    {"who": "tap-pm", "can": true, "why": "the project's PM opens the project"},
    {"who": "tap-staff", "can": true, "why": "Staff with a task open its project"}
  ]
}
$cases$::jsonb);

select plan((select (jsonb_array_length(cases->'examples') + jsonb_array_length(cases->'projects'))::integer from shared));

insert into public.aitask_workspaces(id,name) values ('pgtap-tap','Task action parity');
insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select '00000000-0000-0000-0000-000000000000', md5(member->>'id')::uuid, 'authenticated', 'authenticated', (member->>'id')||'@aitask.local', '', now(), '{}', '{}', now(), now()
from shared, jsonb_array_elements(cases->'members') member;
insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,department,departments)
select member->>'id', 'pgtap-tap', md5(member->>'id')::uuid, member->>'id', (member->>'id')||'@aitask.local', member->>'role', member->'departments'->>0,
  array(select jsonb_array_elements_text(member->'departments'))
from shared, jsonb_array_elements(cases->'members') member;
insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
('pgtap-tap','client','tap-client','{"id":"tap-client","clientName":"Parity Co","createdBy":"tap-pm"}'),
('pgtap-tap','project','tap-project','{"id":"tap-project","clientId":"tap-client","clientName":"Parity Co","projectName":"Parity","services":["Design"],"createdBy":"tap-pm","projectManagerIds":["tap-pm"],"hodMemberIds":["tap-hod"],"staffMemberIds":["tap-staff","tap-staff-two"]}');
insert into public.aitask_entities(workspace_id,entity_type,entity_id,data)
select 'pgtap-tap', 'task', task->>'id', jsonb_build_object('title',task->>'id','clientId','tap-client','clientName','Parity Co','projectId','tap-project','projectName','Parity',
  'department','Designer','createdBy','tap-pm','visibility','internal','isCompleted',false) || task
from shared, jsonb_array_elements(cases->'tasks') task;

create function pg_temp.try_status(p_who text, p_task text, p_status text) returns text language plpgsql as $$
declare
  v_op jsonb;
  v_result jsonb;
begin
  select jsonb_build_object('kind','entity','action','update','entityType','task','entityId',entity_id,'parentId',parent_id,'expectedVersion',version,
    'data',data || jsonb_build_object('status',p_status,'isCompleted',p_status='Completed')) into strict v_op
  from public.aitask_entities where workspace_id='pgtap-tap' and entity_type='task' and entity_id=p_task;
  perform set_config('request.jwt.claims', json_build_object('sub', md5(p_who)::uuid, 'role', 'authenticated')::text, true),
    set_config('request.jwt.claim.sub', md5(p_who)::uuid::text, true), set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  -- Undo each save, so every example starts from the same task.
  begin
    v_result := public.aitask_execute_command('pgtap-tap', gen_random_uuid(), 'task.update', jsonb_build_array(v_op), null);
    raise exception using errcode = 'PT001', message = coalesce(v_result->>'ok','false') || ': ' || coalesce(v_result->>'error','');
  exception when sqlstate 'PT001' then
    reset role;
    return sqlerrm;
  end;
end;
$$;

select is(split_part(outcome, ':', 1), example->>'can', (example->>'why') || ' [' || outcome || ']')
from shared, jsonb_array_elements(cases->'examples') example,
  lateral (select pg_temp.try_status(example->>'who', example->>'task', example->>'to') as outcome) tried;

create function pg_temp.opens_project(p_who text) returns text language plpgsql as $$
declare
  v_found boolean;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', md5(p_who)::uuid, 'role', 'authenticated')::text, true),
    set_config('request.jwt.claim.sub', md5(p_who)::uuid::text, true), set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select exists(select 1 from public.aitask_entities where workspace_id='pgtap-tap' and entity_type='project' and entity_id='tap-project') into v_found;
  reset role;
  return v_found::text;
end;
$$;

select is(pg_temp.opens_project(example->>'who'), example->>'can', example->>'why')
from shared, jsonb_array_elements(cases->'projects') example;

select * from finish();
rollback;
