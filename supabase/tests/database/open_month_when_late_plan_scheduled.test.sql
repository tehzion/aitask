begin;

create extension if not exists pgtap with schema extensions;
select plan(7);

-- Dates are relative to today in Malaysia, as the trigger uses it.
create temporary table fixture_dates as
select
  (now() at time zone 'Asia/Kuala_Lumpur')::date as today,
  ((now() at time zone 'Asia/Kuala_Lumpur')::date - interval '1 month')::date as previous_start,
  ((now() at time zone 'Asia/Kuala_Lumpur')::date + interval '1 month')::date as next_start,
  extract(day from (now() at time zone 'Asia/Kuala_Lumpur')::date)::integer as billing_day;

insert into public.aitask_workspaces(id, name) values ('late-schedule-test', 'Late next-month plan');

insert into public.aitask_entities(workspace_id, entity_type, entity_id, data)
select 'late-schedule-test', 'client_plan', item.id, item.data
from fixture_dates d,
lateral (values
  ('late-source', jsonb_build_object('id','late-source','clientId','late-client','clientName','Late client','name','Source','revision',1,'status','Active','currency','MYR','serviceItems', '[{"id":"item","name":"Video","unit":"video","quantity":2,"platforms":[],"unitPriceMinor":0}]'::jsonb,'discountType','none','discountValue',0,'taxRateBps',0,'startDate',d.previous_start,'billingDay',d.billing_day,'nextCycleStart',d.today,'createdBy','fixture','createdAt','2026-09-01T00:00:00Z','updatedAt','2026-09-01T00:00:00Z')),
  ('late-revision', jsonb_build_object('id','late-revision','clientId','late-client','clientName','Late client','name','Next month','revision',2,'status','Draft','currency','MYR','serviceItems', '[{"id":"item","name":"Video","unit":"video","quantity":2,"platforms":[],"unitPriceMinor":0}]'::jsonb,'discountType','none','discountValue',0,'taxRateBps',0,'startDate',d.today,'billingDay',d.billing_day,'supersedesPlanId','late-source','effectiveFromCycleStart',d.today,'revisionScheduleStatus','draft','createdBy','fixture','createdAt','2026-09-01T00:00:00Z','updatedAt','2026-09-01T00:00:00Z')),
  ('early-source', jsonb_build_object('id','early-source','clientId','early-client','clientName','Early client','name','Source','revision',1,'status','Active','currency','MYR','serviceItems','[]'::jsonb,'discountType','none','discountValue',0,'taxRateBps',0,'startDate',d.today,'billingDay',d.billing_day,'nextCycleStart',d.next_start,'createdBy','fixture','createdAt','2026-09-01T00:00:00Z','updatedAt','2026-09-01T00:00:00Z')),
  ('early-revision', jsonb_build_object('id','early-revision','clientId','early-client','clientName','Early client','name','Next month','revision',2,'status','Draft','currency','MYR','serviceItems','[]'::jsonb,'discountType','none','discountValue',0,'taxRateBps',0,'startDate',d.next_start,'billingDay',d.billing_day,'supersedesPlanId','early-source','effectiveFromCycleStart',d.next_start,'revisionScheduleStatus','draft','createdBy','fixture','createdAt','2026-09-01T00:00:00Z','updatedAt','2026-09-01T00:00:00Z'))
) as item(id, data);

create temporary table version_before as select version from public.aitask_workspaces where id = 'late-schedule-test';

update public.aitask_entities set data = jsonb_set(data, '{revisionScheduleStatus}', '"scheduled"')
where workspace_id = 'late-schedule-test' and entity_type = 'client_plan' and entity_id in ('late-revision', 'early-revision');

select is(
  (select count(*)::integer from public.aitask_entities where workspace_id = 'late-schedule-test' and entity_type = 'service_cycle'),
  0,
  'nothing opens before the save commits'
);

-- The save ran as a signed-in member inside a plan command; the trigger
-- must run like the nightly job and then put these back.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000abcd', true);
select set_config('aitask.command_type', 'client_plan.manage', true);
set constraints public.aitask_open_month_for_scheduled_plan immediate;

select is(
  (select count(*)::integer from public.aitask_entities c, fixture_dates d where c.workspace_id = 'late-schedule-test' and c.entity_type = 'service_cycle' and c.data ->> 'planId' = 'late-revision' and c.period_start = d.today),
  1,
  'a plan scheduled on the day its month starts opens that month at once'
);
select is(
  (select count(*)::integer from public.aitask_entities where workspace_id = 'late-schedule-test' and entity_type = 'deliverable'),
  2,
  'its deliverables are created with it'
);
select is(
  (select string_agg(entity_id || '=' || (data ->> 'status'), ',' order by entity_id) from public.aitask_entities where workspace_id = 'late-schedule-test' and entity_type = 'client_plan' and client_id = 'late-client'),
  'late-revision=Active,late-source=Ended',
  'the new plan takes over from the old one'
);
select is(
  (select count(*)::integer from public.aitask_entities where workspace_id = 'late-schedule-test' and entity_type = 'service_cycle' and client_id = 'early-client'),
  0,
  'a plan scheduled for a later date still waits for its day'
);
select ok(
  (select version from public.aitask_workspaces where id = 'late-schedule-test') > (select version from version_before),
  'open apps see a newer workspace version and reload'
);
select is(
  current_setting('request.jwt.claim.sub', true) || ' / ' || current_setting('aitask.command_type', true),
  '00000000-0000-0000-0000-00000000abcd / client_plan.manage',
  'the caller''s session settings are restored'
);

select * from finish();
rollback;
