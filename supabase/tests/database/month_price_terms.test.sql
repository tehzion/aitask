begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

-- Plan edits and add-ons keep prices in the pricing snapshot, never on the plan
-- or month record (23 Dec 2026). The app sends records without prices.
insert into public.aitask_workspaces(id, name) values ('pgtap-month-price', 'Plan edit');

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
select id, 'authenticated', 'authenticated', email, '{}', '{}'
from (values
  ('00000000-0000-0000-0000-000000009901'::uuid, 'mp-pm@aitask.local'),
  ('00000000-0000-0000-0000-000000009902', 'mp-staff@aitask.local'),
  ('00000000-0000-0000-0000-000000009903', 'mp-client@aitask.local')
) as accounts(id, email);

insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name)
values
  ('mp-pm', 'pgtap-month-price', '00000000-0000-0000-0000-000000009901', 'Owner PM', 'mp-pm@aitask.local', 'Project Manager', 'Management', '{}', null),
  ('mp-staff', 'pgtap-month-price', '00000000-0000-0000-0000-000000009902', 'Editor', 'mp-staff@aitask.local', 'Staff', 'Video Editor', array['Video Editor'], null),
  ('mp-client', 'pgtap-month-price', '00000000-0000-0000-0000-000000009903', 'Client', 'mp-client@aitask.local', 'Client', 'Client', array['Client'], 'Edit Co');

-- The running month covers today; last month is closed.
create temporary table mp_dates as
select date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur'))::date as this_start,
  (date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur')) + interval '1 month - 1 day')::date as this_end,
  (date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur')) - interval '1 month')::date as last_start,
  (date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur')) - interval '1 day')::date as last_end;

insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
select 'pgtap-month-price', t.entity_type, t.entity_id, t.parent_id, t.data from mp_dates d, lateral (values
  ('client', 'edit-co', null::text, '{"id":"edit-co","clientName":"Edit Co","createdBy":"mp-pm"}'::jsonb),
  ('project', 'edit-project', 'edit-co', '{"id":"edit-project","name":"Content","clientId":"edit-co","clientName":"Edit Co","createdBy":"mp-pm","projectManagerIds":["mp-pm"]}'::jsonb),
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
  select data from public.aitask_entities where workspace_id = 'pgtap-month-price' and entity_id = p_id;
$$;
create function pg_temp.deliveries(p_cycle text) returns text language sql as $$
  select string_agg(data ->> 'title', ', ' order by data ->> 'serviceItemId', (data ->> 'sequence')::integer)
  from public.aitask_entities where workspace_id = 'pgtap-month-price' and entity_type = 'deliverable' and cycle_id = p_cycle;
$$;

-- True when a plan or month record carries no price, discount or tax.
create function pg_temp.unpriced(p_id text) returns boolean language sql as $$
  select data ->> 'discountValue' = '0' and data ->> 'taxRateBps' = '0'
    and not exists (select 1 from jsonb_array_elements(data -> 'serviceItems') item where item ->> 'unitPriceMinor' <> '0')
  from public.aitask_entities where workspace_id = 'pgtap-month-price' and entity_id = p_id;
$$;
create function pg_temp.total(p_id text) returns bigint language sql as $$
  select (data ->> 'totalMinor')::bigint from public.aitask_entities where workspace_id = 'pgtap-month-price' and entity_id = p_id;
$$;
-- The app's next save of the month: its own copy, always without prices.
create function pg_temp.app_saves_month(p_note text) returns void language sql as $$
  update public.aitask_entities set data = data || jsonb_build_object('notes', p_note, 'discountValue', 0, 'taxRateBps', 0,
    'serviceItems', (select jsonb_agg(item || '{"unitPriceMinor":0}'::jsonb) from jsonb_array_elements(data -> 'serviceItems') item))
  where workspace_id = 'pgtap-month-price' and entity_id = 'month-this';
$$;

-- An add-on keeps the month's other prices and its tax.
select pg_temp.act_as('00000000-0000-0000-0000-000000009901');
set local role authenticated;
select lives_ok($$select public.aitask_add_month_addon('pgtap-month-price', 'month-this', '{"id":"extra","name":"Event coverage","unit":"event","quantity":1,"unitPriceMinor":30000}')$$,
  'a PM adds an add-on');
reset role;
select is(pg_temp.total('price-this'), 140400::bigint, 'the add-on is added to the month''s total (130000 plus 8% tax)');
select ok(pg_temp.unpriced('month-this'), 'the month record carries no price after an add-on');
select lives_ok($$select pg_temp.app_saves_month('after add-on')$$, 'the app can save the month after an add-on');

-- Editing the plan keeps the add-on's price and leaves no price on the records.
select pg_temp.act_as('00000000-0000-0000-0000-000000009901');
set local role authenticated;
select lives_ok($$select public.aitask_edit_running_plan('pgtap-month-price', 'edit-plan', 'New price',
  '[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":60000,"platforms":["IG"]}]', 'percent', 1000, 800)$$, 'the plan gets a new price');
reset role;
select is(pg_temp.total('price-this'), 145800::bigint, 'the month has the new price and the add-on (150000 less 10%, plus 8%)');
select is(pg_temp.total('price-plan'), 116640::bigint, 'the plan has the new price (120000 less 10%, plus 8%)');
select ok(pg_temp.unpriced('month-this') and pg_temp.unpriced('edit-plan'), 'neither record carries a price after a plan edit');
select lives_ok($$select pg_temp.app_saves_month('after plan edit')$$, 'the app can save the month after a plan edit');
select throws_ok($$update public.aitask_entities set data = jsonb_set(data, '{serviceItems,0,quantity}', '9')
  where workspace_id = 'pgtap-month-price' and entity_id = 'month-this'$$,
  '23514', 'A published service cycle keeps its frozen price terms.', 'a published month still refuses other changes to its services');

-- Removing the add-on keeps the rest.
select pg_temp.act_as('00000000-0000-0000-0000-000000009901');
set local role authenticated;
select lives_ok($$select public.aitask_remove_month_addon('pgtap-month-price', 'month-this', 'extra')$$, 'the add-on is removed');
reset role;
select is(pg_temp.total('price-this'), 116640::bigint, 'the month goes back to the plan price');

-- A next-month plan with only a different price keeps it.
insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
select 'pgtap-month-price', 'client_plan', 'plan-next', 'edit-co', data || jsonb_build_object('id', 'plan-next', 'status', 'Draft', 'supersedesPlanId', 'edit-plan')
from public.aitask_entities where workspace_id = 'pgtap-month-price' and entity_id = 'edit-plan';
insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
select 'pgtap-month-price', 'service_pricing_snapshot', 'price-next', 'plan-next', data || '{"id":"price-next","parentId":"plan-next","itemPrices":[{"serviceItemId":"reel","unitPriceMinor":70000}],"totalMinor":136080}'
from public.aitask_entities where workspace_id = 'pgtap-month-price' and entity_id = 'price-plan';
select pg_temp.act_as('00000000-0000-0000-0000-000000009901');
set local role authenticated;
select is(public.aitask_edit_running_plan('pgtap-month-price', 'edit-plan', 'New price',
  '[{"id":"reel","name":"Reel","unit":"video","quantity":2,"unitPriceMinor":50000,"platforms":["IG"]}]', 'none', 0, 800) ->> 'nextPlan', 'kept',
  'next month''s own price is kept');
reset role;
select is(pg_temp.total('price-next'), 136080::bigint, 'its total stays');

-- The repair: put month-this in the state the old add-on command left it in.
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
select set_config('aitask.edit_month_pricing', 'month-this', true), set_config('aitask.command_type', 'service_cycle.addon', true);
update public.aitask_entities set data = data || '{"itemPrices":[{"serviceItemId":"reel","unitPriceMinor":0},{"serviceItemId":"extra","unitPriceMinor":30000}],"taxRateBps":0,"subtotalMinor":30000,"taxMinor":0,"totalMinor":30000}'
where workspace_id = 'pgtap-month-price' and entity_id = 'price-this';
update public.aitask_entities set data = jsonb_set(data, '{serviceItems}', (data -> 'serviceItems')
  || '[{"id":"extra","name":"Event coverage","unit":"event","quantity":1,"unitPriceMinor":30000,"platforms":[],"oneOff":true}]')
where workspace_id = 'pgtap-month-price' and entity_id = 'month-this';
select set_config('aitask.edit_month_pricing', '', true), set_config('aitask.command_type', '', true);
select throws_ok($$select pg_temp.app_saves_month('before repair')$$, '23514', 'A published service cycle keeps its frozen price terms.',
  'before the repair the app''s save is refused');
select lives_ok($$select private.aitask_repair_month_price_terms()$$, 'the repair runs');
select is(pg_temp.total('price-this'), 140400::bigint, 'the month gets its service price and tax back, and keeps the add-on');
select ok(pg_temp.unpriced('month-this'), 'the month record carries no price after the repair');
select lives_ok($$select pg_temp.app_saves_month('after repair')$$, 'after the repair the app''s save works');
select is(private.aitask_repair_month_price_terms() ->> 'restored', '0', 'running the repair again changes nothing');

select * from finish();
rollback;
