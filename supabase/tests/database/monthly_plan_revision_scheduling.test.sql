begin;

create extension if not exists pgtap with schema extensions;
select plan(13);

insert into public.aitask_workspaces(id, name) values
  ('revision-draft-test', 'Draft revision scheduling regression'),
  ('revision-scheduled-test', 'Scheduled revision scheduling regression');

insert into public.aitask_entities(workspace_id, entity_type, entity_id, data) values
  (
    'revision-draft-test', 'client_plan', 'draft-source',
    '{"id":"draft-source","clientId":"draft-client","clientName":"Draft client","name":"Source","revision":1,"status":"Active","currency":"MYR","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0,"startDate":"2026-09-09","billingDay":9,"nextCycleStart":"2026-10-09","createdBy":"fixture","createdAt":"2026-09-01T00:00:00Z","updatedAt":"2026-09-01T00:00:00Z"}'::jsonb
  ),
  (
    'revision-draft-test', 'client_plan', 'draft-revision',
    '{"id":"draft-revision","clientId":"draft-client","clientName":"Draft client","name":"Draft revision","revision":2,"status":"Draft","currency":"MYR","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0,"startDate":"2026-10-09","billingDay":9,"supersedesPlanId":"draft-source","effectiveFromCycleStart":"2026-10-09","revisionScheduleStatus":"draft","createdBy":"fixture","createdAt":"2026-09-01T00:00:00Z","updatedAt":"2026-09-01T00:00:00Z"}'::jsonb
  ),
  (
    'revision-scheduled-test', 'client_plan', 'scheduled-source',
    '{"id":"scheduled-source","clientId":"scheduled-client","clientName":"Scheduled client","name":"Source","revision":1,"status":"Active","currency":"MYR","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0,"startDate":"2026-09-09","billingDay":9,"nextCycleStart":"2026-10-09","createdBy":"fixture","createdAt":"2026-09-01T00:00:00Z","updatedAt":"2026-09-01T00:00:00Z"}'::jsonb
  ),
  (
    'revision-scheduled-test', 'client_plan', 'scheduled-revision',
    '{"id":"scheduled-revision","clientId":"scheduled-client","clientName":"Scheduled client","name":"Scheduled revision","revision":2,"status":"Draft","currency":"MYR","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0,"startDate":"2026-10-09","billingDay":9,"supersedesPlanId":"scheduled-source","effectiveFromCycleStart":"2026-10-09","revisionScheduleStatus":"scheduled","createdBy":"fixture","createdAt":"2026-09-01T00:00:00Z","updatedAt":"2026-09-01T00:00:00Z"}'::jsonb
  );

select is(
  private.aitask_generate_due_service_cycles('revision-draft-test', '2026-10-09'::date),
  0,
  'no month is opened while next month''s plan is only a draft'
);
select is(
  (select data ->> 'status' from public.aitask_entities where workspace_id = 'revision-draft-test' and entity_type = 'client_plan' and entity_id = 'draft-source'),
  'Active',
  'an unscheduled draft does not end the active source plan'
);
select is(
  (select data ->> 'status' from public.aitask_entities where workspace_id = 'revision-draft-test' and entity_type = 'client_plan' and entity_id = 'draft-revision'),
  'Draft',
  'an unscheduled revision remains a draft at its proposed boundary'
);

select is(
  private.aitask_generate_due_service_cycles('revision-scheduled-test', '2026-10-09'::date),
  1,
  'the due cycle is generated after activating a scheduled revision'
);
select is(
  (select data ->> 'status' from public.aitask_entities where workspace_id = 'revision-scheduled-test' and entity_type = 'client_plan' and entity_id = 'scheduled-source'),
  'Ended',
  'a scheduled revision ends the source plan at the boundary'
);
select is(
  (select data ->> 'status' from public.aitask_entities where workspace_id = 'revision-scheduled-test' and entity_type = 'client_plan' and entity_id = 'scheduled-revision'),
  'Active',
  'a scheduled revision becomes active at the boundary'
);
select is(
  (select data ->> 'planId' from public.aitask_entities where workspace_id = 'revision-scheduled-test' and entity_type = 'service_cycle' and period_start = '2026-10-09'::date),
  'scheduled-revision',
  'the generated cycle uses the explicitly scheduled revision'
);

select is(
  (select data ->> 'nextCycleStart' from public.aitask_entities where workspace_id = 'revision-draft-test' and entity_type = 'client_plan' and entity_id = 'draft-source'),
  '2026-10-09',
  'a plan waiting for next month''s plan keeps its open start date'
);

-- A next-month plan written late starts on the open date, with no gap and no
-- further catch-up; one scheduled for a later date skips the months before it.
insert into public.aitask_workspaces(id, name) values
  ('revision-late-test', 'Late next-month plan'),
  ('revision-skip-test', 'Next-month plan for a later date');
insert into public.aitask_entities(workspace_id, entity_type, entity_id, data) values
  ('revision-late-test', 'client_plan', 'late-source',
    '{"id":"late-source","clientId":"late-client","clientName":"Late client","name":"Source","revision":1,"status":"Active","currency":"MYR","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0,"startDate":"2026-09-09","billingDay":9,"nextCycleStart":"2026-10-09","createdBy":"fixture","createdAt":"2026-09-01T00:00:00Z","updatedAt":"2026-09-01T00:00:00Z"}'::jsonb),
  ('revision-late-test', 'client_plan', 'late-revision',
    '{"id":"late-revision","clientId":"late-client","clientName":"Late client","name":"Late revision","revision":2,"status":"Draft","currency":"MYR","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0,"startDate":"2026-10-09","billingDay":9,"supersedesPlanId":"late-source","effectiveFromCycleStart":"2026-10-09","revisionScheduleStatus":"scheduled","createdBy":"fixture","createdAt":"2026-09-01T00:00:00Z","updatedAt":"2026-09-01T00:00:00Z"}'::jsonb),
  ('revision-skip-test', 'client_plan', 'skip-source',
    '{"id":"skip-source","clientId":"skip-client","clientName":"Skip client","name":"Source","revision":1,"status":"Active","currency":"MYR","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0,"startDate":"2026-09-09","billingDay":9,"nextCycleStart":"2026-10-09","createdBy":"fixture","createdAt":"2026-09-01T00:00:00Z","updatedAt":"2026-09-01T00:00:00Z"}'::jsonb),
  ('revision-skip-test', 'client_plan', 'skip-revision',
    '{"id":"skip-revision","clientId":"skip-client","clientName":"Skip client","name":"Later revision","revision":2,"status":"Draft","currency":"MYR","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0,"startDate":"2026-12-09","billingDay":9,"supersedesPlanId":"skip-source","effectiveFromCycleStart":"2026-12-09","revisionScheduleStatus":"scheduled","createdBy":"fixture","createdAt":"2026-09-01T00:00:00Z","updatedAt":"2026-09-01T00:00:00Z"}'::jsonb);

select is(
  private.aitask_generate_due_service_cycles('revision-late-test', '2026-12-03'::date),
  1,
  'a late next-month plan opens exactly one month'
);
select is(
  (select array_agg(period_start order by period_start)::text from public.aitask_entities where workspace_id = 'revision-late-test' and entity_type = 'service_cycle'),
  '{2026-10-09}',
  'the late plan starts on the open date, with no gap'
);
select is(
  private.aitask_generate_due_service_cycles('revision-skip-test', '2026-11-20'::date),
  0,
  'a plan scheduled for a later date waits for that date'
);
select is(
  private.aitask_generate_due_service_cycles('revision-skip-test', '2026-12-09'::date),
  1,
  'a plan scheduled for a later date opens its month on that date'
);
select is(
  (select array_agg(period_start order by period_start)::text from public.aitask_entities where workspace_id = 'revision-skip-test' and entity_type = 'service_cycle'),
  '{2026-12-09}',
  'a plan scheduled for a later date skips the months before it'
);

select * from finish();
rollback;
