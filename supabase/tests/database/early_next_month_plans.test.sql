begin;

create extension if not exists pgtap with schema extensions;
select plan(12);

-- Next month's plan may start early, inside the running month (9 Dec 2026).
insert into public.aitask_workspaces(id, name) values ('early-plan-test', 'Early next-month plan');
insert into public.aitask_entities(workspace_id, entity_type, entity_id, data) values
  ('early-plan-test', 'client_plan', 'early-source',
    '{"id":"early-source","clientId":"early-client","clientName":"Early client","name":"Source","revision":1,"status":"Active","currency":"MYR","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0,"startDate":"2026-10-13","billingDay":13,"nextCycleStart":"2026-12-13","createdBy":"fixture","createdAt":"2026-10-01T00:00:00Z","updatedAt":"2026-10-01T00:00:00Z"}'::jsonb),
  ('early-plan-test', 'service_cycle', 'early-past',
    '{"id":"early-past","clientId":"early-client","clientName":"Early client","planId":"early-source","planRevision":1,"periodStart":"2026-10-13","periodEnd":"2026-11-12","status":"Published","publishedAt":"2026-10-13T00:00:00Z","currency":"MYR","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0,"createdAt":"2026-10-13T00:00:00Z","updatedAt":"2026-10-13T00:00:00Z"}'::jsonb),
  ('early-plan-test', 'service_cycle', 'early-running',
    '{"id":"early-running","clientId":"early-client","clientName":"Early client","planId":"early-source","planRevision":1,"periodStart":"2026-11-13","periodEnd":"2026-12-12","status":"Published","publishedAt":"2026-11-13T00:00:00Z","currency":"MYR","serviceItems":[{"id":"s1","name":"Post","quantity":2}],"discountType":"none","discountValue":0,"taxRateBps":0,"createdAt":"2026-11-13T00:00:00Z","updatedAt":"2026-11-13T00:00:00Z"}'::jsonb),
  ('early-plan-test', 'client_plan', 'early-revision',
    '{"id":"early-revision","clientId":"early-client","clientName":"Early client","name":"Early revision","revision":2,"status":"Draft","currency":"MYR","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0,"startDate":"2026-12-01","billingDay":1,"supersedesPlanId":"early-source","effectiveFromCycleStart":"2026-12-01","revisionScheduleStatus":"scheduled","createdBy":"fixture","createdAt":"2026-12-01T00:00:00Z","updatedAt":"2026-12-01T00:00:00Z"}'::jsonb);

select is(private.aitask_generate_due_service_cycles('early-plan-test', '2026-11-30'::date), 0,
  'an early plan waits for its own start date');
select is((select data ->> 'periodEnd' from public.aitask_entities where workspace_id = 'early-plan-test' and entity_id = 'early-running'),
  '2026-12-12', 'the running month is untouched before the early start');

select is(private.aitask_generate_due_service_cycles('early-plan-test', '2026-12-09'::date), 1,
  'an early plan opens its month inside the running month');
select is((select data ->> 'periodEnd' from public.aitask_entities where workspace_id = 'early-plan-test' and entity_id = 'early-running'),
  '2026-11-30', 'the running month ends the day before the early start');
select is((select data -> 'serviceItems' from public.aitask_entities where workspace_id = 'early-plan-test' and entity_id = 'early-running'),
  '[{"id":"s1","name":"Post","quantity":2}]'::jsonb, 'the running month keeps its frozen price terms');
select is((select data ->> 'periodEnd' from public.aitask_entities where workspace_id = 'early-plan-test' and entity_id = 'early-past'),
  '2026-11-12', 'earlier months are untouched');
select is((select array_agg((data ->> 'periodStart') || '..' || (data ->> 'periodEnd') order by data ->> 'periodStart')::text
    from public.aitask_entities where workspace_id = 'early-plan-test' and entity_type = 'service_cycle' and data ->> 'planId' = 'early-revision'),
  '{2026-12-01..2026-12-31}', 'the new month starts on the chosen date');
select is((select data ->> 'status' from public.aitask_entities where workspace_id = 'early-plan-test' and entity_id = 'early-source'),
  'Ended', 'the source plan ends');
select is((select data ->> 'nextCycleStart' from public.aitask_entities where workspace_id = 'early-plan-test' and entity_id = 'early-revision'),
  '2027-01-01', 'the new plan continues on its own billing day');
select ok(exists(select 1 from public.aitask_audit_events where workspace_id = 'early-plan-test' and entity_id = 'early-running' and changed_fields = array['periodEnd']),
  'shortening the running month is audited');

-- Outside the job, a published month still keeps its end date.
select throws_ok($$update public.aitask_entities set data = jsonb_set(data, '{periodEnd}', '"2026-11-20"') where workspace_id = 'early-plan-test' and entity_id = 'early-running'$$,
  '23514', 'A published service cycle keeps its frozen price terms.', 'a published month cannot be shortened by hand');

-- A start on or before the running month's first day does not cut it.
insert into public.aitask_workspaces(id, name) values ('early-plan-floor', 'Early plan floor');
insert into public.aitask_entities(workspace_id, entity_type, entity_id, data) values
  ('early-plan-floor', 'client_plan', 'floor-source',
    '{"id":"floor-source","clientId":"floor-client","clientName":"Floor client","name":"Source","revision":1,"status":"Active","currency":"MYR","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0,"startDate":"2026-11-13","billingDay":13,"nextCycleStart":"2026-12-13","createdBy":"fixture","createdAt":"2026-10-01T00:00:00Z","updatedAt":"2026-10-01T00:00:00Z"}'::jsonb),
  ('early-plan-floor', 'service_cycle', 'floor-running',
    '{"id":"floor-running","clientId":"floor-client","clientName":"Floor client","planId":"floor-source","planRevision":1,"periodStart":"2026-11-13","periodEnd":"2026-12-12","status":"Draft","currency":"MYR","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0,"createdAt":"2026-11-13T00:00:00Z","updatedAt":"2026-11-13T00:00:00Z"}'::jsonb),
  ('early-plan-floor', 'client_plan', 'floor-revision',
    '{"id":"floor-revision","clientId":"floor-client","clientName":"Floor client","name":"Floor revision","revision":2,"status":"Draft","currency":"MYR","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0,"startDate":"2026-11-13","billingDay":13,"supersedesPlanId":"floor-source","effectiveFromCycleStart":"2026-11-13","revisionScheduleStatus":"scheduled","createdBy":"fixture","createdAt":"2026-12-01T00:00:00Z","updatedAt":"2026-12-01T00:00:00Z"}'::jsonb);
select private.aitask_generate_due_service_cycles('early-plan-floor', '2026-12-09'::date);
select is((select data ->> 'periodEnd' from public.aitask_entities where workspace_id = 'early-plan-floor' and entity_id = 'floor-running'),
  '2026-12-12', 'a start on the running month''s first day leaves it whole');

select * from finish();
rollback;
