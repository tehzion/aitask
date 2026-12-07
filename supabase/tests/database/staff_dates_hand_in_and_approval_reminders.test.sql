begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

insert into auth.users(instance_id,id,aud,role,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000008401','authenticated','authenticated','h-staff@aitask.local','','{}','{}',now(),now()),
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000008402','authenticated','authenticated','h-pm@aitask.local','','{}','{}',now(),now()),
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000008403','authenticated','authenticated','h-hod@aitask.local','','{}','{}',now(),now());
insert into public.aitask_workspaces(id,name,reminder_timezone) values ('pgtap-handed-in','Handed-in work','Asia/Kuala_Lumpur');
insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,client_name,department,departments,permissions,is_super_admin) values
('h-pm','pgtap-handed-in','00000000-0000-0000-0000-000000008402','Owner PM','h-pm@aitask.local','Project Manager',null,'Management',array['Management'],'{}',false),
('h-hod','pgtap-handed-in','00000000-0000-0000-0000-000000008403','HOD','h-hod@aitask.local','HOD',null,'Designer',array['Designer'],'{}',false),
('h-staff','pgtap-handed-in','00000000-0000-0000-0000-000000008401','Staff','h-staff@aitask.local','Staff',null,'Designer',array['Designer'],'{}',false);

create function pg_temp.task(p_id text, p_due_offset integer, p_status text, p_mode text default 'pm') returns jsonb language sql as $$
  select jsonb_build_object('id',p_id,'clientName','Hand Co','title','Job '||p_id,'status',p_status,'isCompleted',false,'serviceType','Design',
    'assignedTo','h-staff','responsibleHodId','h-hod','createdBy','h-pm','assignedBy','h-pm','department','Designer','visibility','internal',
    'approvalMode',p_mode,'priority','Medium','clientApprovalStatus','Pending','revisionCount',0,'startDate','2026-12-01',
    'dueDate',to_char((now() at time zone 'Asia/Kuala_Lumpur')::date + p_due_offset,'YYYY-MM-DD'));
$$;
create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', case when p_user is null then '' else json_build_object('sub', p_user, 'role', 'authenticated')::text end, true),
         set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
$$;
create function pg_temp.work_state(p_id text) returns jsonb language sql as $$
  select data->'workState' from public.aitask_entities where workspace_id='pgtap-handed-in' and entity_type='task' and entity_id=p_id;
$$;
create function pg_temp.notified(p_title text, p_task text) returns text[] language sql as $$
  select coalesce(array_agg(data->>'targetUserId' order by data->>'targetUserId'), '{}')
  from public.aitask_entities
  where workspace_id='pgtap-handed-in' and entity_type='notification' and data->>'title'=p_title and data->'route'->>'entityId'=p_task;
$$;

insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
('pgtap-handed-in','task','work',pg_temp.task('work',5,'In Progress')),
('pgtap-handed-in','task','hod-lane',pg_temp.task('hod-lane',5,'In Progress','hod')),
('pgtap-handed-in','task','late-working',pg_temp.task('late-working',-2,'In Progress')),
('pgtap-handed-in','task','late-waiting',pg_temp.task('late-waiting',-2,'Waiting Approval')),
('pgtap-handed-in','task','late-approved',pg_temp.task('late-approved',-2,'Approved')),
('pgtap-handed-in','task','due-working',pg_temp.task('due-working',0,'Revision')),
('pgtap-handed-in','task','due-waiting',pg_temp.task('due-waiting',0,'Waiting Approval'));

-- 1. Staff cannot move dates; the HOD and PM can.
select pg_temp.act_as('00000000-0000-0000-0000-000000008401');
select throws_ok($$update public.aitask_entities set data = jsonb_set(data,'{dueDate}','"2027-01-20"') where workspace_id='pgtap-handed-in' and entity_id='work'$$,
  '23514', 'Only a Project Manager or HOD can change task dates.', 'Staff cannot move a due date');
select throws_ok($$update public.aitask_entities set data = jsonb_set(data,'{startDate}','"2026-12-02"') where workspace_id='pgtap-handed-in' and entity_id='work'$$,
  '23514', 'Only a Project Manager or HOD can change task dates.', 'Staff cannot move a start date');

-- 2. Handing in records the hand-in time.
update public.aitask_entities set data = jsonb_set(data,'{status}','"Waiting Approval"') where workspace_id='pgtap-handed-in' and entity_id in ('work','hod-lane');
select ok(pg_temp.work_state('work') ->> 'handedInAt' = pg_temp.work_state('work') ->> 'reviewRequestedAt', 'handing in records when the work was handed in');

select pg_temp.act_as('00000000-0000-0000-0000-000000008403');
select lives_ok($$update public.aitask_entities set data = jsonb_set(data,'{dueDate}','"2027-01-21"') where workspace_id='pgtap-handed-in' and entity_id='hod-lane'$$, 'the HOD can move a due date');

select pg_temp.act_as('00000000-0000-0000-0000-000000008402');
select lives_ok($$update public.aitask_entities set data = jsonb_set(data,'{dueDate}','"2027-01-22"') where workspace_id='pgtap-handed-in' and entity_id='late-working'$$, 'the PM can move a due date');
update public.aitask_entities set data = jsonb_set(data,'{dueDate}',to_jsonb(to_char((now() at time zone 'Asia/Kuala_Lumpur')::date - 2,'YYYY-MM-DD'))) where workspace_id='pgtap-handed-in' and entity_id='late-working';

-- The hand-in time survives the PM's approval.
create temp table hand_in as select pg_temp.work_state('work') ->> 'handedInAt' as at;
update public.aitask_entities set data = jsonb_set(data,'{status}','"Approved"') where workspace_id='pgtap-handed-in' and entity_id='work';
select is(pg_temp.work_state('work') ->> 'handedInAt', (select at from hand_in), 'the hand-in time is kept after approval');
select is(pg_temp.work_state('work') ->> 'reviewRequestedAt', null, 'the open review request is cleared after approval');

-- 3. Staff are not reminded of deadlines for work already handed in.
select pg_temp.act_as(null);
select private.aitask_generate_overdue_task_notices('pgtap-handed-in', now());
select is(pg_temp.notified('Task Overdue','late-working'), array['h-hod','h-pm','h-staff'], 'work still with the assignee is announced to them as overdue');
select is(pg_temp.notified('Task Overdue','late-waiting'), array['h-hod','h-pm'], 'handed-in work is announced to the reviewers, not the assignee');
select is(pg_temp.notified('Task Overdue','late-approved'), array['h-hod','h-pm'], 'approved work waiting to be completed is not announced to the assignee');
select private.aitask_generate_due_task_reminders('pgtap-handed-in', now());
select ok('h-staff' = any(pg_temp.notified('Task Deadline Approaching','due-working')), 'the assignee is reminded of work in revision that is due today');
select ok(not ('h-staff' = any(pg_temp.notified('Task Deadline Approaching','due-waiting'))), 'the assignee is not reminded of work already handed in');

-- 4. The PM is reminded once work has waited more than 24 hours for them.
create temp table checkpoints as select
  (((now() at time zone 'Asia/Kuala_Lumpur')::date + 2) + time '10:00') at time zone 'Asia/Kuala_Lumpur' as later;
select is(private.aitask_generate_approval_wait_reminders('pgtap-handed-in', now() + interval '1 hour'), 0, 'nothing is sent within the first 24 hours');
select is(private.aitask_generate_approval_wait_reminders('pgtap-handed-in', (select later from checkpoints)), 1,
  'one reminder after 24 hours, for the PM lane only');
select is(pg_temp.notified('Waiting for Your Approval','work'), array['h-pm'], 'the owning PM is reminded, not the assignee or the HOD');
select is(private.aitask_generate_approval_wait_reminders('pgtap-handed-in', (select later from checkpoints) + interval '3 hours'), 0,
  'a task is reminded at most once a day');

select * from finish();
rollback;
