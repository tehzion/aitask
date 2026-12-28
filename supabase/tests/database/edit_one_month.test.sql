begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

-- Each month keeps its own services and price (28 Dec 2026).
insert into public.aitask_workspaces(id, name) values ('pgtap-one-month', 'Plan edit');

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
select id, 'authenticated', 'authenticated', email, '{}', '{}'
from (values
  ('00000000-0000-0000-0000-000000009801'::uuid, 'om-pm@aitask.local'),
  ('00000000-0000-0000-0000-000000009802', 'om-staff@aitask.local'),
  ('00000000-0000-0000-0000-000000009803', 'om-client@aitask.local')
) as accounts(id, email);

insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name)
values
  ('om-pm', 'pgtap-one-month', '00000000-0000-0000-0000-000000009801', 'Owner PM', 'om-pm@aitask.local', 'Project Manager', 'Management', '{}', null),
  ('om-staff', 'pgtap-one-month', '00000000-0000-0000-0000-000000009802', 'Editor', 'om-staff@aitask.local', 'Staff', 'Video Editor', array['Video Editor'], null),
  ('om-client', 'pgtap-one-month', '00000000-0000-0000-0000-000000009803', 'Client', 'om-client@aitask.local', 'Client', 'Client', array['Client'], 'Edit Co');

-- The running month covers today; last month is closed.
create temporary table om_dates as
select date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur'))::date as this_start,
  (date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur')) + interval '1 month - 1 day')::date as this_end,
  (date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur')) - interval '1 month')::date as last_start,
  (date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur')) - interval '1 day')::date as last_end;

insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
select 'pgtap-one-month', t.entity_type, t.entity_id, t.parent_id, t.data from om_dates d, lateral (values
  ('client', 'edit-co', null::text, '{"id":"edit-co","clientName":"Edit Co","createdBy":"om-pm"}'::jsonb),
  ('project', 'edit-project', 'edit-co', '{"id":"edit-project","name":"Content","clientId":"edit-co","clientName":"Edit Co","createdBy":"om-pm","projectManagerIds":["om-pm"]}'::jsonb),
  ('client_plan', 'edit-plan', 'edit-co', jsonb_build_object('id','edit-plan','clientId','edit-co','clientName','Edit Co','name','RM3000 package','status','Active','supersedesPlanId','edit-plan-old',
    'startDate', d.last_start, 'billingDay', 1, 'nextCycleStart', d.this_end + 1, 'revision', 1, 'currency', 'MYR',
    'serviceItems', '[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":0,"platforms":["IG"]}]'::jsonb,
    'discountType','none','discountValue',0,'taxRateBps',0)),
  -- An earlier version of the plan, with one closed month.
  ('client_plan', 'edit-plan-old', 'edit-co', jsonb_build_object('id','edit-plan-old','clientId','edit-co','clientName','Edit Co','name','RM2000 package','status','Ended',
    'startDate', d.last_start - 31, 'billingDay', 1, 'revision', 1, 'currency', 'MYR',
    'serviceItems', '[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":0,"platforms":["IG"]}]'::jsonb,
    'discountType','none','discountValue',0,'taxRateBps',0)),
  ('service_cycle', 'month-old', 'edit-plan-old', jsonb_build_object('id','month-old','clientId','edit-co','clientName','Edit Co','planId','edit-plan-old','planRevision',1,
    'periodStart', d.last_start - 31, 'periodEnd', d.last_start - 1, 'status','Completed','publishedAt','2026-01-01T00:00:00Z','currency','MYR',
    'serviceItems','[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":0,"platforms":["IG"]}]'::jsonb,'discountType','none','discountValue',0,'taxRateBps',0)),
  ('service_cycle', 'month-last', 'edit-plan', jsonb_build_object('id','month-last','clientId','edit-co','clientName','Edit Co','planId','edit-plan','planRevision',1,
    'periodStart', d.last_start, 'periodEnd', d.last_end, 'status','Completed','publishedAt','2026-01-01T00:00:00Z','currency','MYR','pricingSnapshotId','price-last',
    'serviceItems','[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":0,"platforms":["IG"]}]'::jsonb,'discountType','none','discountValue',0,'taxRateBps',0)),
  ('service_cycle', 'month-this', 'edit-plan', jsonb_build_object('id','month-this','clientId','edit-co','clientName','Edit Co','planId','edit-plan','planRevision',1,
    'periodStart', d.this_start, 'periodEnd', d.this_end, 'status','Published','publishedAt','2026-01-01T00:00:00Z','currency','MYR','pricingSnapshotId','price-this',
    'serviceItems','[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":0,"platforms":["IG"]}]'::jsonb,'discountType','none','discountValue',0,'taxRateBps',0)),
  ('service_pricing_snapshot', 'price-this', 'month-this', '{"id":"price-this","clientId":"edit-co","parentType":"service_cycle","parentId":"month-this","currency":"MYR","itemPrices":[{"serviceItemId":"reel","unitPriceMinor":50000}],"discountType":"none","discountValue":0,"taxRateBps":800,"subtotalMinor":100000,"discountMinor":0,"taxMinor":8000,"totalMinor":108000}'::jsonb),
  ('service_pricing_snapshot', 'price-plan', 'edit-plan', '{"id":"price-plan","clientId":"edit-co","parentType":"client_plan","parentId":"edit-plan","currency":"MYR","itemPrices":[{"serviceItemId":"reel","unitPriceMinor":50000}],"discountType":"none","discountValue":0,"taxRateBps":800,"subtotalMinor":100000,"discountMinor":0,"taxMinor":8000,"totalMinor":108000}'::jsonb),
  ('service_pricing_snapshot', 'price-last', 'month-last', '{"id":"price-last","clientId":"edit-co","parentType":"service_cycle","parentId":"month-last","currency":"MYR","itemPrices":[{"serviceItemId":"reel","unitPriceMinor":50000}],"discountType":"none","discountValue":0,"taxRateBps":0,"subtotalMinor":100000,"discountMinor":0,"taxMinor":0,"totalMinor":100000}'::jsonb),
  ('deliverable', 'reel-1', 'month-this', '{"id":"reel-1","clientId":"edit-co","clientName":"Edit Co","planId":"edit-plan","cycleId":"month-this","serviceItemId":"reel","sequence":1,"title":"Reel 1","status":"In Progress","taskIds":[],"attachments":[]}'::jsonb),
  ('deliverable', 'reel-2', 'month-this', '{"id":"reel-2","clientId":"edit-co","clientName":"Edit Co","planId":"edit-plan","cycleId":"month-this","serviceItemId":"reel","sequence":2,"title":"Reel 2","status":"Planned","taskIds":[],"attachments":[]}'::jsonb)
) as t(entity_type, entity_id, parent_id, data);

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;
create function pg_temp.row_data(p_id text) returns jsonb language sql as $$
  select data from public.aitask_entities where workspace_id = 'pgtap-one-month' and entity_id = p_id;
$$;
create function pg_temp.deliveries(p_cycle text) returns text language sql as $$
  select string_agg(data ->> 'title', ', ' order by data ->> 'serviceItemId', (data ->> 'sequence')::integer)
  from public.aitask_entities where workspace_id = 'pgtap-one-month' and entity_type = 'deliverable' and cycle_id = p_cycle;
$$;

create function pg_temp.total(p_id text) returns bigint language sql as $$
  select (data ->> 'totalMinor')::bigint from public.aitask_entities where workspace_id = 'pgtap-one-month' and entity_id = p_id;
$$;

-- Next month's plan, copied from the running plan and not changed since.
insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
select 'pgtap-one-month', 'client_plan', 'plan-next', 'edit-co', data || jsonb_build_object('id', 'plan-next', 'status', 'Draft', 'supersedesPlanId', 'edit-plan')
from public.aitask_entities where workspace_id = 'pgtap-one-month' and entity_id = 'edit-plan';
insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
select 'pgtap-one-month', 'service_pricing_snapshot', 'price-next', 'plan-next', data || '{"id":"price-next","parentId":"plan-next"}'
from public.aitask_entities where workspace_id = 'pgtap-one-month' and entity_id = 'price-plan';

create function pg_temp.edit_month(p_month text, p_items text) returns jsonb language sql as $$
  select public.aitask_edit_month_services('pgtap-one-month', p_month, p_items::jsonb, 'none', 0, 0);
$$;

-- Who may change a month.
select pg_temp.act_as('00000000-0000-0000-0000-000000009802');
set local role authenticated;
select throws_ok($$select pg_temp.edit_month('month-last', '[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":1}]')$$,
  '42501', 'Only a Project Manager can change plans and add-ons.', 'Staff cannot change a month');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000009803');
set local role authenticated;
select throws_ok($$select pg_temp.edit_month('month-last', '[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":1}]')$$,
  '42501', null, 'a client login cannot change a month');
reset role;
select ok(not has_function_privilege('anon', 'public.aitask_edit_month_services(text,text,jsonb,text,bigint,integer,bigint)', 'execute'), 'nobody signed out can call it');

-- A new price for last month changes last month only.
select pg_temp.act_as('00000000-0000-0000-0000-000000009801');
set local role authenticated;
select lives_ok($$select pg_temp.edit_month('month-last', '[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":86400,"platforms":["IG"]}]')$$, 'a PM corrects a closed month');
reset role;
select is(pg_temp.total('price-last'), 172800::bigint, 'last month has its new price');
select is(pg_temp.row_data('month-last') ->> 'status', 'Completed', 'it stays closed');
select is(pg_temp.total('price-this'), 108000::bigint, 'this month keeps its price');
select is(pg_temp.total('price-plan'), 108000::bigint, 'the plan keeps its price');
select is(pg_temp.total('price-next'), 108000::bigint, 'next month''s plan keeps its price');

-- Editing the plan does not change next month's plan.
select pg_temp.act_as('00000000-0000-0000-0000-000000009801');
set local role authenticated;
select is(public.aitask_edit_running_plan('pgtap-one-month', 'edit-plan', 'New price',
  '[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":60000,"platforms":["IG"]}]', 'none', 0, 0) - 'monthId',
  '{"ok":true,"month":"updated","nextPlan":"kept"}'::jsonb, 'a plan edit reaches this month and not next month''s plan');
reset role;
select is(pg_temp.total('price-this'), 120000::bigint, 'this month follows the plan while it has no terms of its own');
select is(pg_temp.total('price-next'), 108000::bigint, 'an unchanged next-month plan is not rewritten');
select is(pg_temp.total('price-last'), 172800::bigint, 'last month is not rewritten');

-- This month gets its own service; a later plan edit leaves it alone.
select pg_temp.act_as('00000000-0000-0000-0000-000000009801');
set local role authenticated;
select lives_ok($$select pg_temp.edit_month('month-this', '[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":60000,"platforms":["IG"]},{"id":"post","name":"Post","unit":"post","quantity":1,"unitPriceMinor":20000}]')$$, 'this month gets one more service');
reset role;
select is(pg_temp.deliveries('month-this'), 'Post 1, Reel 1, Reel 2', 'its delivery is added');
select is(jsonb_array_length(pg_temp.row_data('edit-plan') -> 'serviceItems'), 1, 'the plan does not get the service');
select pg_temp.act_as('00000000-0000-0000-0000-000000009801');
set local role authenticated;
select is(public.aitask_edit_running_plan('pgtap-one-month', 'edit-plan', 'Cheaper',
  '[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":100,"platforms":["IG"]}]', 'none', 0, 0) ->> 'month', 'kept', 'a plan edit leaves a month with its own terms');
reset role;
select is(pg_temp.total('price-this'), 140000::bigint, 'its price stays');

-- Two people have this month open: the second save does not replace the first.
create temporary table om_opened as select version from public.aitask_entities where workspace_id = 'pgtap-one-month' and entity_id = 'month-this';
grant select on om_opened to authenticated;
create function pg_temp.edit_opened(p_price integer) returns jsonb language sql as $$
  select public.aitask_edit_month_services('pgtap-one-month', 'month-this', jsonb_build_array(
    jsonb_build_object('id','reel','name','Reel','unit','video','quantity',2,'unitPriceMinor',p_price,'platforms',jsonb_build_array('IG')),
    jsonb_build_object('id','post','name','Post','unit','post','quantity',1,'unitPriceMinor',20000,'platforms','[]'::jsonb)), 'none', 0, 0, (select version from om_opened));
$$;
select pg_temp.act_as('00000000-0000-0000-0000-000000009801');
set local role authenticated;
select lives_ok($$select pg_temp.edit_opened(70000)$$, 'the first save goes through');
select throws_ok($$select pg_temp.edit_opened(90000)$$, '23514',
  'This month was changed by someone else while you had it open. Close this window and open it again to see the latest.', 'the second is refused');
select lives_ok($$select pg_temp.edit_opened(70000)$$, 'the first save sent again is not an error');
reset role;
select is(pg_temp.total('price-this'), 160000::bigint, 'the first save stays');
select is(pg_temp.deliveries('month-this'), 'Post 1, Reel 1, Reel 2', 'nothing is added twice');

-- Work, payments and add-ons.
select pg_temp.act_as('00000000-0000-0000-0000-000000009801');
set local role authenticated;
select throws_ok($$select pg_temp.edit_month('month-this', '[{"id":"post","name":"Post","unit":"post","quantity":1,"unitPriceMinor":20000}]')$$,
  '23514', 'Delivery "Reel 1" already has work, so its service and quantity must stay. Lower the quantity only for deliveries not started.', 'a delivery with work is never removed');
select throws_ok($$select public.aitask_add_month_addon('pgtap-one-month', 'month-last', '{"name":"Extra","unit":"post","quantity":1,"unitPriceMinor":100}')$$,
  '23514', 'Only an open month can change its services. Reopen it first.', 'a closed month still refuses an add-on');
select lives_ok($$select pg_temp.edit_month('month-old', '[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":50000},{"id":"post","name":"Post","unit":"post","quantity":1,"unitPriceMinor":1000}]')$$, 'a closed month can gain a service');
reset role;
select is(pg_temp.row_data('month-old') ->> 'status', 'Published', 'it opens again, because the new delivery is not done');
set local aitask.payment_write = 'allowed';
insert into public.aitask_entities(workspace_id, entity_type, entity_id, data) values
  ('pgtap-one-month', 'service_cycle_payment', 'pay-last', '{"id":"pay-last","cycleId":"month-last","clientId":"edit-co","amountMinor":1000,"paymentDate":"2026-12-02","createdBy":"om-pm","createdAt":"2026-12-02T00:00:00Z"}');
select pg_temp.act_as('00000000-0000-0000-0000-000000009801');
set local role authenticated;
select throws_ok($$select pg_temp.edit_month('month-last', '[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":1}]')$$,
  '23514', 'This month has a payment recorded. Void the payment before changing its services or price.', 'a month with a payment keeps its price');
reset role;

select * from finish();
rollback;
