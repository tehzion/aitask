begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into public.aitask_workspaces(id, name)
values ('pgtap-plan-date-log', 'Plan date corrections');

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
select id, 'authenticated', 'authenticated', email, '{}', '{}'
from (values
  ('00000000-0000-0000-0000-000000002421'::uuid, 'plan-date-owner@aitask.local'),
  ('00000000-0000-0000-0000-000000002422', 'plan-date-outside@aitask.local'),
  ('00000000-0000-0000-0000-000000002423', 'plan-date-client@aitask.local')
) as accounts(id, email);

insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name)
values
  ('date-owner', 'pgtap-plan-date-log', '00000000-0000-0000-0000-000000002421', 'Plan owner', 'plan-date-owner@aitask.local', 'Project Manager', 'Management', '{}', null),
  ('date-outside', 'pgtap-plan-date-log', '00000000-0000-0000-0000-000000002422', 'Other PM', 'plan-date-outside@aitask.local', 'Project Manager', 'Management', '{}', null),
  ('date-client', 'pgtap-plan-date-log', '00000000-0000-0000-0000-000000002423', 'Plan client', 'plan-date-client@aitask.local', 'Client', 'Client', array['Client'], 'Dates Co');

insert into public.aitask_entities(workspace_id, entity_type, entity_id, data)
values
  ('pgtap-plan-date-log', 'client', 'dates-company', '{"id":"dates-company","clientName":"Dates Co","createdBy":"date-owner"}'),
  ('pgtap-plan-date-log', 'client_plan', 'dates-ended-plan',
    '{"id":"dates-ended-plan","clientId":"dates-company","clientName":"Dates Co","name":"Historical plan","status":"Ended","startDate":"2026-09-01","contractEndDate":"2026-10-01","billingDay":1,"serviceItems":[],"revision":1}'),
  ('pgtap-plan-date-log', 'service_cycle', 'dates-month',
    '{"id":"dates-month","clientId":"dates-company","clientName":"Dates Co","planId":"dates-ended-plan","status":"Published","publishedAt":"2026-09-01T00:00:00Z","periodStart":"2026-09-01","periodEnd":"2026-09-30","pricingSnapshotId":"dates-price","serviceItems":[]}'),
  ('pgtap-plan-date-log', 'service_pricing_snapshot', 'dates-price',
    '{"id":"dates-price","clientId":"dates-company","parentType":"service_cycle","parentId":"dates-month","totalMinor":9000}');

create function pg_temp.plan_dates_update(patch jsonb)
returns text language sql as $$
  select public.aitask_execute_service_command(
    'pgtap-plan-date-log', gen_random_uuid(), 'client_plan.manage',
    jsonb_build_array(jsonb_build_object(
      'kind', 'entity', 'entityType', 'client_plan', 'entityId', plan.entity_id,
      'parentId', plan.client_id, 'action', 'update',
      'expectedVersion', plan.version, 'data', plan.data || patch
    )), null
  ) ->> 'ok'
  from public.aitask_entities plan
  where plan.workspace_id = 'pgtap-plan-date-log' and plan.entity_id = 'dates-ended-plan';
$$;

select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000002421', true);
set local role authenticated;

select is(pg_temp.plan_dates_update('{"startDate":"2026-09-03","contractEndDate":"2026-10-03","billingDay":3}'), 'true', 'Owning PM can correct dates on an ended plan');
select is(public.aitask_get_plan_date_activity('pgtap-plan-date-log', 'dates-company') #>> '{events,0,actorName}', 'Plan owner', 'Plan date activity credits the saved actor');
select is(public.aitask_get_plan_date_activity('pgtap-plan-date-log', 'dates-company') #> '{events,0,changes}',
  '[{"field":"startDate","before":"2026-09-01","after":"2026-09-03"},{"field":"billingDay","before":"1","after":"3"},{"field":"contractEndDate","before":"2026-10-01","after":"2026-10-03"}]'::jsonb,
  'Activity records the before and after values for all three date fields');
select is((select data ->> 'periodStart' from public.aitask_entities where workspace_id = 'pgtap-plan-date-log' and entity_id = 'dates-month'), '2026-09-01', 'Plan changes preserve the published month start');
select is((select data ->> 'totalMinor' from public.aitask_entities where workspace_id = 'pgtap-plan-date-log' and entity_id = 'dates-price'), '9000', 'Plan changes preserve the frozen price');
select is(pg_temp.plan_dates_update('{"startDate":"2026-02-30"}'), 'false', 'Impossible dates are rejected by the command');
select is(pg_temp.plan_dates_update('{"contractEndDate":"2026-09-02"}'), 'false', 'Contract end cannot precede the corrected start');
select is(jsonb_array_length(public.aitask_get_plan_date_activity('pgtap-plan-date-log', 'dates-company') -> 'events'), 1, 'Rejected edits do not create activity');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000002422', true);
select is(public.aitask_get_plan_date_activity('pgtap-plan-date-log', 'dates-company') ->> 'code', 'FORBIDDEN', 'Other PM cannot read the company plan activity');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000002423', true);
select is(public.aitask_get_plan_date_activity('pgtap-plan-date-log', 'dates-company') ->> 'code', 'FORBIDDEN', 'Client cannot read internal plan date activity');

reset role;
select * from finish();
rollback;
