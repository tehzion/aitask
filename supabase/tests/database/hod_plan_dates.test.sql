begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

insert into public.aitask_workspaces(id, name) values ('pgtap-hod-plan-dates', 'HOD plan dates');

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
select id, 'authenticated', 'authenticated', email, '{}', '{}'
from (values
  ('00000000-0000-0000-0000-000000009101'::uuid, 'hpd-pm@aitask.local'),
  ('00000000-0000-0000-0000-000000009102', 'hpd-hod@aitask.local'),
  ('00000000-0000-0000-0000-000000009103', 'hpd-staff@aitask.local'),
  ('00000000-0000-0000-0000-000000009104', 'hpd-other-pm@aitask.local'),
  ('00000000-0000-0000-0000-000000009105', 'hpd-client@aitask.local'),
  ('00000000-0000-0000-0000-000000009106', 'hpd-project-pm@aitask.local')
) as accounts(id, email);

insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name)
values
  ('hpd-pm', 'pgtap-hod-plan-dates', '00000000-0000-0000-0000-000000009101', 'Owner PM', 'hpd-pm@aitask.local', 'Project Manager', 'Management', '{}', null),
  ('hpd-hod', 'pgtap-hod-plan-dates', '00000000-0000-0000-0000-000000009102', 'Video HOD', 'hpd-hod@aitask.local', 'HOD', 'Video Editor', array['Video Editor'], null),
  ('hpd-staff', 'pgtap-hod-plan-dates', '00000000-0000-0000-0000-000000009103', 'Editor', 'hpd-staff@aitask.local', 'Staff', 'Video Editor', array['Video Editor'], null),
  ('hpd-other-pm', 'pgtap-hod-plan-dates', '00000000-0000-0000-0000-000000009104', 'Other PM', 'hpd-other-pm@aitask.local', 'Project Manager', 'Management', '{}', null),
  ('hpd-client', 'pgtap-hod-plan-dates', '00000000-0000-0000-0000-000000009105', 'Client', 'hpd-client@aitask.local', 'Client', 'Client', array['Client'], 'Plan Co'),
  ('hpd-project-pm', 'pgtap-hod-plan-dates', '00000000-0000-0000-0000-000000009106', 'Project PM', 'hpd-project-pm@aitask.local', 'Project Manager', 'Management', '{}', null);

insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data) values
  ('pgtap-hod-plan-dates', 'client', 'plan-co', null, '{"id":"plan-co","clientName":"Plan Co","createdBy":"hpd-pm"}'),
  ('pgtap-hod-plan-dates', 'client', 'far-co', null, '{"id":"far-co","clientName":"Far Co","createdBy":"hpd-other-pm"}'),
  ('pgtap-hod-plan-dates', 'project', 'plan-project', 'plan-co',
    '{"id":"plan-project","name":"Videos","clientId":"plan-co","clientName":"Plan Co","createdBy":"hpd-pm","projectManagerIds":["hpd-pm","hpd-project-pm"]}'),
  ('pgtap-hod-plan-dates', 'task', 'hod-task', 'plan-project',
    '{"id":"hod-task","title":"Edit reel","clientId":"plan-co","clientName":"Plan Co","projectId":"plan-project","assignedTo":"hpd-hod","createdBy":"hpd-pm","department":"Video Editor","status":"In Progress","priority":"Medium","serviceType":"Video","isCompleted":false,"visibility":"internal","startDate":"2026-12-01","dueDate":"2026-12-20"}'),
  ('pgtap-hod-plan-dates', 'client_plan', 'plan-active', 'plan-co',
    '{"id":"plan-active","clientId":"plan-co","clientName":"Plan Co","name":"Monthly videos","status":"Active","startDate":"2026-10-01","billingDay":1,"contractEndDate":"2027-09-30","serviceItems":[{"id":"i1","name":"Reel","quantity":4}],"revision":1}'),
  ('pgtap-hod-plan-dates', 'client_plan', 'plan-draft', 'plan-co',
    '{"id":"plan-draft","clientId":"plan-co","clientName":"Plan Co","name":"Next plan","status":"Draft","startDate":"2027-01-01","billingDay":1,"serviceItems":[],"revision":2}'),
  ('pgtap-hod-plan-dates', 'client_plan', 'plan-far', 'far-co',
    '{"id":"plan-far","clientId":"far-co","clientName":"Far Co","name":"Far plan","status":"Active","startDate":"2026-10-01","billingDay":1,"serviceItems":[],"revision":1}');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;
create function pg_temp.plan(p_id text) returns jsonb language sql as $$
  select data from public.aitask_entities where workspace_id = 'pgtap-hod-plan-dates' and entity_type = 'client_plan' and entity_id = p_id;
$$;
create function pg_temp.notified() returns text[] language sql as $$
  select coalesce(array_agg(data ->> 'targetUserId' order by data ->> 'targetUserId'), '{}')
  from public.aitask_entities
  where workspace_id = 'pgtap-hod-plan-dates' and entity_type = 'notification' and data ->> 'title' = 'Plan Dates Updated';
$$;

-- The HOD corrects the dates of a running plan for a company they work on.
select pg_temp.act_as('00000000-0000-0000-0000-000000009102');
set local role authenticated;
select is(public.aitask_update_client_plan_dates('pgtap-hod-plan-dates', 'plan-active', '2026-10-05', 5, '2027-10-04') ->> 'ok', 'true',
  'the HOD can change the plan dates of a company they work on');
reset role;
select is(pg_temp.plan('plan-active') ->> 'startDate', '2026-10-05', 'the start date moved');
select is(pg_temp.plan('plan-active') ->> 'billingDay', '5', 'the billing day moved');
select is(pg_temp.plan('plan-active') ->> 'contractEndDate', '2027-10-04', 'the contract end moved');
select is((pg_temp.plan('plan-active') - array['startDate','billingDay','contractEndDate','updatedAt']),
  '{"id":"plan-active","clientId":"plan-co","clientName":"Plan Co","name":"Monthly videos","status":"Active","serviceItems":[{"id":"i1","name":"Reel","quantity":4}],"revision":1}'::jsonb,
  'nothing else in the plan changed');
select is(pg_temp.notified(), array['hpd-pm','hpd-project-pm'], 'the company owner and its project PMs are told');
select ok((select data ->> 'message' from public.aitask_entities where workspace_id = 'pgtap-hod-plan-dates' and entity_type = 'notification' and data ->> 'targetUserId' = 'hpd-pm')
  = 'Video HOD changed the start date, billing day, contract end of "Monthly videos" for Plan Co.', 'the notice says who changed what');

-- The HOD sees the plan's date history.
select pg_temp.act_as('00000000-0000-0000-0000-000000009102');
set local role authenticated;
select is(public.aitask_get_plan_date_activity('pgtap-hod-plan-dates', 'plan-co') #>> '{events,0,actorName}', 'Video HOD', 'the HOD sees who changed the dates');

-- Limits.
select throws_ok($$select public.aitask_update_client_plan_dates('pgtap-hod-plan-dates', 'plan-far', '2026-10-05', 5, null)$$,
  '42501', 'This company is outside your portfolio.', 'the HOD cannot change a company they do not work on');
select throws_ok($$select public.aitask_update_client_plan_dates('pgtap-hod-plan-dates', 'plan-draft', '2027-01-05', 5, null)$$,
  '23514', 'Edit the dates on the draft plan.', 'draft plans stay with the PM');
select throws_ok($$select public.aitask_update_client_plan_dates('pgtap-hod-plan-dates', 'plan-active', '2026-02-30', 5, null)$$,
  '23514', 'Choose a valid service start date.', 'impossible dates are refused');
select throws_ok($$select public.aitask_update_client_plan_dates('pgtap-hod-plan-dates', 'plan-active', '2026-10-05', 5, '2026-09-01')$$,
  '23514', 'Contract end date cannot be before the start date.', 'the contract cannot end before it starts');
select is(public.aitask_execute_service_command('pgtap-hod-plan-dates', gen_random_uuid(), 'client_plan.manage',
  jsonb_build_array(jsonb_build_object('kind','entity','entityType','client_plan','entityId','plan-active','parentId','plan-co','action','update',
    'expectedVersion',1,'data','{"id":"plan-active","name":"Renamed"}'::jsonb)), null) ->> 'code',
  'FORBIDDEN', 'the HOD still cannot change anything else in a plan');
reset role;

-- Staff and clients cannot.
select pg_temp.act_as('00000000-0000-0000-0000-000000009103');
set local role authenticated;
select throws_ok($$select public.aitask_update_client_plan_dates('pgtap-hod-plan-dates', 'plan-active', '2026-10-06', 6, null)$$,
  '42501', 'Only a Project Manager or HOD can change plan dates.', 'Staff cannot change plan dates');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000009105');
set local role authenticated;
select throws_ok($$select public.aitask_update_client_plan_dates('pgtap-hod-plan-dates', 'plan-active', '2026-10-06', 6, null)$$,
  '42501', 'Only a Project Manager or HOD can change plan dates.', 'Clients cannot change plan dates');
reset role;

-- The owning PM can also use it, and is not notified of their own change.
select pg_temp.act_as('00000000-0000-0000-0000-000000009101');
set local role authenticated;
select is(public.aitask_update_client_plan_dates('pgtap-hod-plan-dates', 'plan-active', '2026-10-07', 7, '') ->> 'ok', 'true', 'the PM can change the dates too');
reset role;

select * from finish();
rollback;
