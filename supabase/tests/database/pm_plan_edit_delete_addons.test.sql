begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

-- PMs edit a running plan, add add-ons, and delete plans (14 Dec 2026).
insert into public.aitask_workspaces(id, name) values ('pgtap-plan-edit', 'Plan edit');

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
select id, 'authenticated', 'authenticated', email, '{}', '{}'
from (values
  ('00000000-0000-0000-0000-000000009401'::uuid, 'pe-pm@aitask.local'),
  ('00000000-0000-0000-0000-000000009402', 'pe-staff@aitask.local'),
  ('00000000-0000-0000-0000-000000009403', 'pe-client@aitask.local')
) as accounts(id, email);

insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name)
values
  ('pe-pm', 'pgtap-plan-edit', '00000000-0000-0000-0000-000000009401', 'Owner PM', 'pe-pm@aitask.local', 'Project Manager', 'Management', '{}', null),
  ('pe-staff', 'pgtap-plan-edit', '00000000-0000-0000-0000-000000009402', 'Editor', 'pe-staff@aitask.local', 'Staff', 'Video Editor', array['Video Editor'], null),
  ('pe-client', 'pgtap-plan-edit', '00000000-0000-0000-0000-000000009403', 'Client', 'pe-client@aitask.local', 'Client', 'Client', array['Client'], 'Edit Co');

-- The running month covers today; last month is closed.
create temporary table pe_dates as
select date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur'))::date as this_start,
  (date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur')) + interval '1 month - 1 day')::date as this_end,
  (date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur')) - interval '1 month')::date as last_start,
  (date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur')) - interval '1 day')::date as last_end;

insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
select 'pgtap-plan-edit', t.entity_type, t.entity_id, t.parent_id, t.data from pe_dates d, lateral (values
  ('client', 'edit-co', null::text, '{"id":"edit-co","clientName":"Edit Co","createdBy":"pe-pm"}'::jsonb),
  ('project', 'edit-project', 'edit-co', '{"id":"edit-project","name":"Content","clientId":"edit-co","clientName":"Edit Co","createdBy":"pe-pm","projectManagerIds":["pe-pm"]}'::jsonb),
  ('client_plan', 'edit-plan', 'edit-co', jsonb_build_object('id','edit-plan','clientId','edit-co','clientName','Edit Co','name','RM3000 package','status','Active','supersedesPlanId','edit-plan-old',
    'startDate', d.last_start, 'billingDay', 1, 'nextCycleStart', d.this_end + 1, 'revision', 1, 'currency', 'MYR',
    'serviceItems', '[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":50000,"platforms":["IG"]}]'::jsonb,
    'discountType','none','discountValue',0,'taxRateBps',0)),
  -- An earlier version of the plan, with one closed month.
  ('client_plan', 'edit-plan-old', 'edit-co', jsonb_build_object('id','edit-plan-old','clientId','edit-co','clientName','Edit Co','name','RM2000 package','status','Ended',
    'startDate', d.last_start - 31, 'billingDay', 1, 'revision', 1, 'currency', 'MYR',
    'serviceItems', '[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":50000,"platforms":["IG"]}]'::jsonb,
    'discountType','none','discountValue',0,'taxRateBps',0)),
  ('service_cycle', 'month-old', 'edit-plan-old', jsonb_build_object('id','month-old','clientId','edit-co','clientName','Edit Co','planId','edit-plan-old','planRevision',1,
    'periodStart', d.last_start - 31, 'periodEnd', d.last_start - 1, 'status','Completed','publishedAt','2026-01-01T00:00:00Z','currency','MYR',
    'serviceItems','[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":50000,"platforms":["IG"]}]'::jsonb,'discountType','none','discountValue',0,'taxRateBps',0)),
  ('service_cycle', 'month-last', 'edit-plan', jsonb_build_object('id','month-last','clientId','edit-co','clientName','Edit Co','planId','edit-plan','planRevision',1,
    'periodStart', d.last_start, 'periodEnd', d.last_end, 'status','Completed','publishedAt','2026-01-01T00:00:00Z','currency','MYR','pricingSnapshotId','price-last',
    'serviceItems','[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":50000,"platforms":["IG"]}]'::jsonb,'discountType','none','discountValue',0,'taxRateBps',0)),
  ('service_cycle', 'month-this', 'edit-plan', jsonb_build_object('id','month-this','clientId','edit-co','clientName','Edit Co','planId','edit-plan','planRevision',1,
    'periodStart', d.this_start, 'periodEnd', d.this_end, 'status','Published','publishedAt','2026-01-01T00:00:00Z','currency','MYR','pricingSnapshotId','price-this',
    'serviceItems','[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":50000,"platforms":["IG"]}]'::jsonb,'discountType','none','discountValue',0,'taxRateBps',0)),
  ('service_pricing_snapshot', 'price-this', 'month-this', '{"id":"price-this","clientId":"edit-co","parentType":"service_cycle","parentId":"month-this","currency":"MYR","itemPrices":[{"serviceItemId":"reel","unitPriceMinor":50000}],"discountType":"none","discountValue":0,"taxRateBps":0,"subtotalMinor":100000,"discountMinor":0,"taxMinor":0,"totalMinor":100000}'::jsonb),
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
  select data from public.aitask_entities where workspace_id = 'pgtap-plan-edit' and entity_id = p_id;
$$;
create function pg_temp.deliveries(p_cycle text) returns text language sql as $$
  select string_agg(data ->> 'title', ', ' order by data ->> 'serviceItemId', (data ->> 'sequence')::integer)
  from public.aitask_entities where workspace_id = 'pgtap-plan-edit' and entity_type = 'deliverable' and cycle_id = p_cycle;
$$;

-- Who may change plans.
select pg_temp.act_as('00000000-0000-0000-0000-000000009402');
set local role authenticated;
select throws_ok($$select public.aitask_delete_client_plan('pgtap-plan-edit', 'edit-plan')$$,
  '42501', 'Only a Project Manager can change plans and add-ons.', 'Staff cannot delete a plan');
select throws_ok($$select public.aitask_add_month_addon('pgtap-plan-edit', 'month-this', '{"name":"Extra","unit":"post","quantity":1,"unitPriceMinor":100}')$$,
  '42501', 'Only a Project Manager can change plans and add-ons.', 'Staff cannot add an add-on');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000009403');
set local role authenticated;
select throws_ok($$select public.aitask_edit_running_plan('pgtap-plan-edit', 'edit-plan', 'X', '[]', 'none', 0, 0)$$,
  '42501', null, 'a client cannot edit a plan');
reset role;

-- Edit the running plan: one more reel, a new service, 10% discount.
select pg_temp.act_as('00000000-0000-0000-0000-000000009401');
set local role authenticated;
select is(public.aitask_edit_running_plan('pgtap-plan-edit', 'edit-plan', 'RM4000 package',
  '[{"id":"reel","name":"Reel","unit":"video","quantity":3,"unitPriceMinor":50000,"platforms":["IG"]},{"id":"post","name":"Post","unit":"post","quantity":1,"unitPriceMinor":20000}]',
  'percent', 1000, 0) ->> 'month', 'updated', 'the running month takes the change');
reset role;
select is(pg_temp.row_data('edit-plan') ->> 'name', 'RM4000 package', 'the plan is renamed');
select is(jsonb_array_length(pg_temp.row_data('month-this') -> 'serviceItems'), 2, 'this month lists both services');
select is(pg_temp.deliveries('month-this'), 'Post 1, Reel 1, Reel 2, Reel 3', 'deliveries are added for the new quantity and service');
select is((pg_temp.row_data('price-this') ->> 'totalMinor')::bigint, 153000::bigint, 'this month''s total is recomputed (170000 less 10%)');
select is(private.aitask_cycle_payment_status('pgtap-plan-edit', 'month-this'), 'unpaid', 'payment status reads the new total');
select is(pg_temp.row_data('month-last') -> 'serviceItems' -> 0 ->> 'quantity', '2', 'last month keeps its services');
select is((pg_temp.row_data('price-last') ->> 'totalMinor')::bigint, 100000::bigint, 'last month keeps its price');

-- A delivery with work cannot be removed by a lower quantity.
select pg_temp.act_as('00000000-0000-0000-0000-000000009401');
set local role authenticated;
select throws_ok($$select public.aitask_edit_running_plan('pgtap-plan-edit', 'edit-plan', 'RM4000 package',
  '[{"id":"post","name":"Post","unit":"post","quantity":1,"unitPriceMinor":20000}]', 'none', 0, 0)$$,
  '23514', 'Delivery "Reel 1" already has work, so its service and quantity must stay. Lower the quantity only for deliveries not started.',
  'a started delivery keeps its service');
-- Lowering to two removes the unstarted third reel.
select lives_ok($$select public.aitask_edit_running_plan('pgtap-plan-edit', 'edit-plan', 'RM4000 package',
  '[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":50000,"platforms":["IG"]},{"id":"post","name":"Post","unit":"post","quantity":1,"unitPriceMinor":20000}]',
  'percent', 1000, 0)$$, 'a lower quantity removes unstarted deliveries');
reset role;
select is(pg_temp.deliveries('month-this'), 'Post 1, Reel 1, Reel 2', 'the third reel is gone');

-- A one-off add-on on this month.
select pg_temp.act_as('00000000-0000-0000-0000-000000009401');
set local role authenticated;
select lives_ok($$select public.aitask_add_month_addon('pgtap-plan-edit', 'month-this', '{"id":"extra","name":"Event coverage","unit":"event","quantity":1,"unitPriceMinor":30000}')$$,
  'a PM adds an add-on to this month');
reset role;
select is(pg_temp.deliveries('month-this'), 'Event coverage 1, Post 1, Reel 1, Reel 2', 'the add-on has its delivery');
select is((pg_temp.row_data('price-this') ->> 'totalMinor')::bigint, 135000::bigint, 'the add-on counts in this month''s total (150000 less 10%)');
select ok(not (pg_temp.row_data('edit-plan') -> 'serviceItems' @> '[{"id":"extra"}]'), 'the plan itself has no add-on');

-- Editing the plan again keeps the month's add-on.
select pg_temp.act_as('00000000-0000-0000-0000-000000009401');
set local role authenticated;
select lives_ok($$select public.aitask_edit_running_plan('pgtap-plan-edit', 'edit-plan', 'RM4000 package',
  '[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":50000,"platforms":["IG"]},{"id":"post","name":"Post","unit":"post","quantity":1,"unitPriceMinor":20000}]',
  'none', 0, 0)$$, 'the plan is edited again');
select lives_ok($$select public.aitask_remove_month_addon('pgtap-plan-edit', 'month-this', 'extra')$$, 'the add-on is removed');
reset role;
select is(pg_temp.deliveries('month-this'), 'Post 1, Reel 1, Reel 2', 'its delivery goes with it');

-- A plan with a payment cannot be deleted.
set local aitask.payment_write = 'allowed';
insert into public.aitask_entities(workspace_id, entity_type, entity_id, data) values
  ('pgtap-plan-edit', 'service_cycle_payment', 'pay-last', '{"id":"pay-last","cycleId":"month-last","clientId":"edit-co","amountMinor":1000,"paymentDate":"2026-12-02","createdBy":"pe-pm","createdAt":"2026-12-02T00:00:00Z"}');
select pg_temp.act_as('00000000-0000-0000-0000-000000009401');
set local role authenticated;
select throws_ok($$select public.aitask_delete_client_plan('pgtap-plan-edit', 'edit-plan')$$,
  '23514', 'This plan has a payment recorded. Void its payments before deleting the plan.', 'a paid plan stays');
reset role;
update public.aitask_entities set data = data || '{"voidedAt":"2026-12-03T00:00:00Z","voidedBy":"pe-pm","voidReason":"test"}'
where workspace_id = 'pgtap-plan-edit' and entity_id = 'pay-last';

-- A payment on an earlier version does not block deleting this plan, and a
-- next-month plan copied from it that has not started goes with it.
insert into public.aitask_entities(workspace_id, entity_type, entity_id, data) values
  ('pgtap-plan-edit', 'service_cycle_payment', 'pay-old', '{"id":"pay-old","cycleId":"month-old","clientId":"edit-co","amountMinor":1000,"paymentDate":"2026-10-02","createdBy":"pe-pm","createdAt":"2026-10-02T00:00:00Z"}');
insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
select 'pgtap-plan-edit', 'client_plan', 'edit-plan-next', 'edit-co', jsonb_build_object('id','edit-plan-next','clientId','edit-co','clientName','Edit Co','name','Next package','status','Draft',
  'supersedesPlanId','edit-plan','startDate', d.this_end + 1, 'billingDay', 1, 'revision', 2, 'currency', 'MYR',
  'serviceItems', '[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":50000,"platforms":["IG"]}]'::jsonb,
  'discountType','none','discountValue',0,'taxRateBps',0)
from pe_dates d;

-- After voiding, only this plan is deleted and hidden from reads.
select pg_temp.act_as('00000000-0000-0000-0000-000000009401');
set local role authenticated;
select lives_ok($$select public.aitask_delete_client_plan('pgtap-plan-edit', 'edit-plan')$$, 'a PM deletes the plan');
select is((select count(*)::integer from public.aitask_entities where workspace_id = 'pgtap-plan-edit'
  and entity_id in ('edit-plan', 'edit-plan-next', 'month-last', 'month-this', 'reel-1', 'reel-2', 'price-this', 'price-last')), 0,
  'the plan, its months, deliveries and next month''s plan are hidden');
select is((select string_agg(entity_id, ', ' order by entity_id) from public.aitask_entities where workspace_id = 'pgtap-plan-edit'
  and entity_type in ('client_plan', 'service_cycle')), 'edit-plan-old, month-old', 'the earlier version keeps its plan and month');
reset role;
select is(pg_temp.row_data('edit-plan') ->> 'status', 'Ended', 'the deleted plan has ended and stays in the records');
select ok(pg_temp.row_data('edit-plan-next') ? 'planDeletedAt', 'next month''s plan is marked deleted');
select ok(not (pg_temp.row_data('edit-plan-old') ? 'planDeletedAt') and not (pg_temp.row_data('month-old') ? 'planDeletedAt'), 'the earlier version is not marked deleted');

select * from finish();
rollback;
