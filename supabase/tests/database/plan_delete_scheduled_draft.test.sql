begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

-- Deleting next month's plan unschedules it, so the month job never starts
-- a deleted plan (post-release audit, 14 Dec 2026).
insert into public.aitask_workspaces(id, name) values ('pgtap-delete-draft', 'Delete draft');

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000009601', 'authenticated', 'authenticated', 'dd-pm@aitask.local', '{}', '{}');

insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name)
values ('dd-pm', 'pgtap-delete-draft', '00000000-0000-0000-0000-000000009601', 'Owner PM', 'dd-pm@aitask.local', 'Project Manager', 'Management', '{}', null);

create temporary table dd_dates as
select (now() at time zone 'Asia/Kuala_Lumpur')::date as today;
grant select on dd_dates to authenticated;

-- A running plan whose next month starts today, and next month's plan,
-- scheduled and due today.
insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
select 'pgtap-delete-draft', t.entity_type, t.entity_id, t.parent_id, t.data from dd_dates d, lateral (values
  ('client', 'draft-co', null::text, '{"id":"draft-co","clientName":"Draft Co","createdBy":"dd-pm"}'::jsonb),
  ('project', 'draft-project', 'draft-co', '{"id":"draft-project","name":"Content","clientId":"draft-co","clientName":"Draft Co","createdBy":"dd-pm","projectManagerIds":["dd-pm"]}'::jsonb),
  ('client_plan', 'running-plan', 'draft-co', jsonb_build_object('id','running-plan','clientId','draft-co','clientName','Draft Co','name','Running','status','Active',
    'startDate', d.today - 30, 'billingDay', 1, 'nextCycleStart', d.today, 'revision', 1, 'currency', 'MYR',
    'serviceItems', '[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":50000,"platforms":[]}]'::jsonb,
    'discountType','none','discountValue',0,'taxRateBps',0)),
  ('client_plan', 'next-plan', 'draft-co', jsonb_build_object('id','next-plan','clientId','draft-co','clientName','Draft Co','name','Next','status','Draft',
    'supersedesPlanId','running-plan','revisionScheduleStatus','scheduled','effectiveFromCycleStart', d.today,
    'startDate', d.today, 'billingDay', 1, 'revision', 2, 'currency', 'MYR',
    'serviceItems', '[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":50000,"platforms":[]}]'::jsonb,
    'discountType','none','discountValue',0,'taxRateBps',0))
) as t(entity_type, entity_id, parent_id, data);

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;
create function pg_temp.row_data(p_id text) returns jsonb language sql as $$
  select data from public.aitask_entities where workspace_id = 'pgtap-delete-draft' and entity_id = p_id;
$$;

select pg_temp.act_as('00000000-0000-0000-0000-000000009601');
set local role authenticated;
select lives_ok($$select public.aitask_delete_client_plan('pgtap-delete-draft', 'next-plan')$$, 'the PM deletes next month''s plan');
reset role;

select ok(pg_temp.row_data('next-plan') ? 'planDeletedAt', 'next month''s plan is marked deleted');
select is(pg_temp.row_data('next-plan') ->> 'revisionScheduleStatus', 'draft', 'and is no longer scheduled');
select is(pg_temp.row_data('running-plan') ->> 'status', 'Active', 'this month''s plan keeps running');

-- The month job runs: it must not start the deleted plan.
select lives_ok($$select private.aitask_generate_due_service_cycles('pgtap-delete-draft', (select today from dd_dates))$$, 'the month job runs');
select is((select string_agg(entity_id || '=' || (data ->> 'status'), ', ' order by entity_id) from public.aitask_entities
  where workspace_id = 'pgtap-delete-draft' and entity_type = 'client_plan'), 'next-plan=Draft, running-plan=Active',
  'the deleted plan was not started');

select * from finish();
rollback;
