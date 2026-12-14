begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

-- Plan History months can be corrected or removed (12 Dec 2026).
insert into public.aitask_workspaces(id, name) values ('pgtap-plan-months', 'Plan months');

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
select id, 'authenticated', 'authenticated', email, '{}', '{}'
from (values
  ('00000000-0000-0000-0000-000000009201'::uuid, 'ppm-pm@aitask.local'),
  ('00000000-0000-0000-0000-000000009202', 'ppm-hod@aitask.local'),
  ('00000000-0000-0000-0000-000000009203', 'ppm-staff@aitask.local'),
  ('00000000-0000-0000-0000-000000009204', 'ppm-client@aitask.local')
) as accounts(id, email);

insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name)
values
  ('ppm-pm', 'pgtap-plan-months', '00000000-0000-0000-0000-000000009201', 'Owner PM', 'ppm-pm@aitask.local', 'Project Manager', 'Management', '{}', null),
  ('ppm-hod', 'pgtap-plan-months', '00000000-0000-0000-0000-000000009202', 'Video HOD', 'ppm-hod@aitask.local', 'HOD', 'Video Editor', array['Video Editor'], null),
  ('ppm-staff', 'pgtap-plan-months', '00000000-0000-0000-0000-000000009203', 'Editor', 'ppm-staff@aitask.local', 'Staff', 'Video Editor', array['Video Editor'], null),
  ('ppm-client', 'pgtap-plan-months', '00000000-0000-0000-0000-000000009204', 'Client', 'ppm-client@aitask.local', 'Client', 'Client', array['Client'], 'Months Co');

insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data) values
  ('pgtap-plan-months', 'client', 'months-co', null, '{"id":"months-co","clientName":"Months Co","createdBy":"ppm-pm"}'),
  ('pgtap-plan-months', 'project', 'months-project', 'months-co',
    '{"id":"months-project","name":"Videos","clientId":"months-co","clientName":"Months Co","createdBy":"ppm-pm","projectManagerIds":["ppm-pm"]}'),
  ('pgtap-plan-months', 'task', 'hod-task', 'months-project',
    '{"id":"hod-task","title":"Edit reel","clientId":"months-co","clientName":"Months Co","projectId":"months-project","assignedTo":"ppm-hod","createdBy":"ppm-pm","department":"Video Editor","status":"In Progress","priority":"Medium","serviceType":"Video","isCompleted":false,"visibility":"internal","startDate":"2026-12-01","dueDate":"2026-12-20","serviceCycleId":"month-dec"}'),
  ('pgtap-plan-months', 'client_plan', 'months-plan', 'months-co',
    '{"id":"months-plan","clientId":"months-co","clientName":"Months Co","name":"RM3000 package","status":"Active","startDate":"2026-11-01","billingDay":1,"nextCycleStart":"2027-01-01","serviceItems":[{"id":"i1","name":"Reel","quantity":4}],"revision":1,"currency":"MYR","discountType":"none","discountValue":0,"taxRateBps":0}'),
  ('pgtap-plan-months', 'service_cycle', 'month-nov', 'months-plan',
    '{"id":"month-nov","clientId":"months-co","clientName":"Months Co","planId":"months-plan","planRevision":1,"periodStart":"2026-11-01","periodEnd":"2026-11-30","status":"Published","publishedAt":"2026-11-01T00:00:00Z","currency":"MYR","serviceItems":[{"id":"i1","name":"Reel","quantity":4}],"discountType":"none","discountValue":0,"taxRateBps":0,"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-11-01T00:00:00Z"}'),
  ('pgtap-plan-months', 'service_cycle', 'month-dec', 'months-plan',
    '{"id":"month-dec","clientId":"months-co","clientName":"Months Co","planId":"months-plan","planRevision":1,"periodStart":"2026-12-01","periodEnd":"2026-12-31","status":"Published","publishedAt":"2026-12-01T00:00:00Z","currency":"MYR","serviceItems":[{"id":"i1","name":"Reel","quantity":4}],"discountType":"none","discountValue":0,"taxRateBps":0,"createdAt":"2026-12-01T00:00:00Z","updatedAt":"2026-12-01T00:00:00Z"}'),
  ('pgtap-plan-months', 'deliverable', 'dec-delivery', 'month-dec',
    '{"id":"dec-delivery","clientId":"months-co","clientName":"Months Co","planId":"months-plan","cycleId":"month-dec","serviceItemId":"i1","sequence":1,"title":"Reel 1","status":"In Progress","taskIds":[],"attachments":[]}');

-- These checks use fixed 2026 dates. The 7-day edit window has its own test
-- (plan_history_edit_window.test.sql), so it is switched off here; the
-- transaction is rolled back at the end.
create or replace function private.aitask_require_month_edit_window(p_workspace_id text, p_month jsonb)
returns void language plpgsql as $fn$ begin end; $fn$;

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;
create function pg_temp.row_data(p_id text) returns jsonb language sql as $$
  select data from public.aitask_entities where workspace_id = 'pgtap-plan-months' and entity_id = p_id;
$$;

-- Who may change months.
select pg_temp.act_as('00000000-0000-0000-0000-000000009203');
set local role authenticated;
select throws_ok($$select public.aitask_remove_service_month('pgtap-plan-months', 'month-dec', 'month-nov')$$,
  '42501', 'Only a Project Manager or HOD can change months in Plan History.', 'Staff cannot remove a month');
select throws_ok($$select public.aitask_update_service_month_dates('pgtap-plan-months', 'month-nov', '2026-11-01', '2026-12-31')$$,
  '42501', 'Only a Project Manager or HOD can change months in Plan History.', 'Staff cannot change month dates');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000009204');
set local role authenticated;
select throws_ok($$select public.aitask_remove_service_month('pgtap-plan-months', 'month-dec', 'month-nov')$$,
  '42501', null, 'a client cannot remove a month');
reset role;

-- Overlaps and bad dates are refused.
select pg_temp.act_as('00000000-0000-0000-0000-000000009201');
set local role authenticated;
select throws_ok($$select public.aitask_update_service_month_dates('pgtap-plan-months', 'month-nov', '2026-11-01', '2026-12-05')$$,
  '23514', 'These dates overlap another month of this plan. Change or remove that month first.', 'months of a plan cannot overlap');
select throws_ok($$select public.aitask_update_service_month_dates('pgtap-plan-months', 'month-nov', '2026-11-20', '2026-11-01')$$,
  '23514', 'The month cannot end before it starts.', 'a month cannot end before it starts');
select throws_ok($$select public.aitask_remove_service_month('pgtap-plan-months', 'month-dec')$$,
  '23514', 'Choose the month that keeps this month''s deliveries and tasks.', 'a month with work needs a month to keep it');
reset role;

-- A month with a payment recorded stays.
set local aitask.payment_write = 'allowed';
insert into public.aitask_entities(workspace_id, entity_type, entity_id, data) values
  ('pgtap-plan-months', 'service_cycle_payment', 'pay-dec', '{"id":"pay-dec","cycleId":"month-dec","clientId":"months-co","amountMinor":1000,"paymentDate":"2026-12-02","createdBy":"ppm-pm","createdAt":"2026-12-02T00:00:00Z"}');
select pg_temp.act_as('00000000-0000-0000-0000-000000009201');
set local role authenticated;
select throws_ok($$select public.aitask_remove_service_month('pgtap-plan-months', 'month-dec', 'month-nov')$$,
  '23514', 'This month has a payment recorded. Void the payment before removing the month.', 'a paid month cannot be removed');
reset role;
update public.aitask_entities set data = data || '{"voidedAt":"2026-12-03T00:00:00Z","voidedBy":"ppm-pm","voidReason":"test"}'
where workspace_id = 'pgtap-plan-months' and entity_id = 'pay-dec';
set local aitask.payment_write = '';

-- The HOD removes December, keeping its work in November.
select pg_temp.act_as('00000000-0000-0000-0000-000000009202');
set local role authenticated;
select is(public.aitask_remove_service_month('pgtap-plan-months', 'month-dec', 'month-nov') ->> 'ok', 'true',
  'the HOD removes a month once its payment is voided');
reset role;
select is(pg_temp.row_data('month-dec') ->> 'status', 'Cancelled', 'the removed month is hidden, not deleted');
select is(pg_temp.row_data('dec-delivery') ->> 'cycleId', 'month-nov', 'its delivery moves to the month kept');
select is((select cycle_id from public.aitask_entities where workspace_id = 'pgtap-plan-months' and entity_id = 'dec-delivery'), 'month-nov',
  'the delivery is indexed under the month kept');
select is(pg_temp.row_data('hod-task') ->> 'serviceCycleId', 'month-nov', 'its task moves to the month kept');
select is(pg_temp.row_data('months-plan') ->> 'nextCycleStart', '2026-12-01', 'the plan continues after the last month left');

-- The PM stretches November to cover December.
select pg_temp.act_as('00000000-0000-0000-0000-000000009201');
set local role authenticated;
select is(public.aitask_update_service_month_dates('pgtap-plan-months', 'month-nov', '2026-11-01', '2026-12-31') ->> 'changed', 'true',
  'the PM changes a started month''s dates');
reset role;
select is((pg_temp.row_data('month-nov') ->> 'periodStart') || '..' || (pg_temp.row_data('month-nov') ->> 'periodEnd'), '2026-11-01..2026-12-31',
  'the month takes the new dates');
select is(pg_temp.row_data('month-nov') -> 'serviceItems', '[{"id":"i1","name":"Reel","quantity":4}]'::jsonb, 'the month keeps its frozen price');
select is(pg_temp.row_data('months-plan') ->> 'nextCycleStart', '2027-01-01', 'next month''s plan is needed from the day after');
select ok(exists(select 1 from public.aitask_entity_history where workspace_id = 'pgtap-plan-months' and entity_id = 'month-nov'
  and changed_fields @> array['periodEnd'] and actor_member_id = 'ppm-pm'), 'the date change is recorded with who made it');

-- Outside these commands a started month still keeps its dates.
select throws_ok($$update public.aitask_entities set data = jsonb_set(data, '{periodEnd}', '"2026-12-20"') where workspace_id = 'pgtap-plan-months' and entity_id = 'month-nov'$$,
  '23514', 'A published service cycle keeps its frozen price terms.', 'a started month cannot be changed directly');

select * from finish();
rollback;
