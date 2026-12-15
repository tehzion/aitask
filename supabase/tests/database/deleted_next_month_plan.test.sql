begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

-- Deleting next month's plan frees the slot: a new next-month plan can be
-- written for the same running plan (release recheck, 15 Dec 2026). Only one
-- live next-month plan per running plan is still allowed.
insert into public.aitask_workspaces(id, name) values ('pgtap-redo-draft', 'Redo draft');

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000009801', 'authenticated', 'authenticated', 'rd-pm@aitask.local', '{}', '{}');

insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name)
values ('rd-pm', 'pgtap-redo-draft', '00000000-0000-0000-0000-000000009801', 'Owner PM', 'rd-pm@aitask.local', 'Project Manager', 'Management', '{}', null);

create function pg_temp.plan_row(p_id text, p_status text, p_source text) returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'clientId', 'redo-co', 'clientName', 'Redo Co', 'name', p_id, 'status', p_status,
    'supersedesPlanId', p_source, 'revisionScheduleStatus', 'draft',
    'startDate', '2027-01-01', 'billingDay', 1, 'nextCycleStart', '2027-01-01', 'revision', case when p_source is null then 1 else 2 end, 'currency', 'MYR',
    'serviceItems', '[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":50000,"platforms":[]}]'::jsonb,
    'discountType', 'none', 'discountValue', 0, 'taxRateBps', 0);
$$;

insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data) values
  ('pgtap-redo-draft', 'client', 'redo-co', null, '{"id":"redo-co","clientName":"Redo Co","createdBy":"rd-pm"}'),
  ('pgtap-redo-draft', 'project', 'redo-project', 'redo-co', '{"id":"redo-project","name":"Content","clientId":"redo-co","clientName":"Redo Co","createdBy":"rd-pm","projectManagerIds":["rd-pm"]}'),
  ('pgtap-redo-draft', 'client_plan', 'running', 'redo-co', pg_temp.plan_row('running', 'Active', null)),
  ('pgtap-redo-draft', 'client_plan', 'next-1', 'redo-co', pg_temp.plan_row('next-1', 'Draft', 'running'));

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;

-- While next month's plan exists, a second one is refused.
select throws_ok($$insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
  values ('pgtap-redo-draft', 'client_plan', 'next-dup', 'redo-co', pg_temp.plan_row('next-dup', 'Draft', 'running'))$$,
  '23505', 'A next-month plan already exists for this service plan.', 'a second next-month plan is refused');

select pg_temp.act_as('00000000-0000-0000-0000-000000009801');
set local role authenticated;
select lives_ok($$select public.aitask_delete_client_plan('pgtap-redo-draft', 'next-1')$$, 'the PM deletes next month''s plan');
reset role;

-- After the delete, a new next-month plan for the same running plan is accepted.
select lives_ok($$insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
  values ('pgtap-redo-draft', 'client_plan', 'next-2', 'redo-co', pg_temp.plan_row('next-2', 'Draft', 'running'))$$,
  'a new next-month plan can be written after the old one was deleted');
select is((select data ->> 'status' from public.aitask_entities where workspace_id = 'pgtap-redo-draft' and entity_id = 'running'), 'Active',
  'the running plan keeps running');

-- The new one now holds the slot again.
select throws_ok($$insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
  values ('pgtap-redo-draft', 'client_plan', 'next-3', 'redo-co', pg_temp.plan_row('next-3', 'Draft', 'running'))$$,
  '23505', 'A next-month plan already exists for this service plan.', 'only one live next-month plan is allowed');

select * from finish();
rollback;
