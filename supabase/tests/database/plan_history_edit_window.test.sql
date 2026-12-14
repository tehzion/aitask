begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

-- A past month can be edited until 7 days after it ends; then only a super
-- admin can change it (14 Dec 2026).
insert into public.aitask_workspaces(id, name) values ('pgtap-edit-window', 'Edit window');

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
select id, 'authenticated', 'authenticated', email, '{}', '{}'
from (values
  ('00000000-0000-0000-0000-000000009501'::uuid, 'ew-pm@aitask.local'),
  ('00000000-0000-0000-0000-000000009502', 'ew-admin@aitask.local')
) as accounts(id, email);

insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name, is_super_admin)
values
  ('ew-pm', 'pgtap-edit-window', '00000000-0000-0000-0000-000000009501', 'Owner PM', 'ew-pm@aitask.local', 'Project Manager', 'Management', '{}', null, false),
  ('ew-admin', 'pgtap-edit-window', '00000000-0000-0000-0000-000000009502', 'Super admin', 'ew-admin@aitask.local', 'Admin', 'Management', '{}', null, true);

-- month-old ended 8 days ago (locked); month-recent ended 7 days ago (last day to edit).
-- They belong to two plans so their dates can be moved without overlapping.
create temporary table ew_dates as
select (now() at time zone 'Asia/Kuala_Lumpur')::date as today;

insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
select 'pgtap-edit-window', t.entity_type, t.entity_id, t.parent_id, t.data from ew_dates d, lateral (values
  ('client', 'window-co', null::text, '{"id":"window-co","clientName":"Window Co","createdBy":"ew-pm"}'::jsonb),
  ('project', 'window-project', 'window-co', '{"id":"window-project","name":"Content","clientId":"window-co","clientName":"Window Co","createdBy":"ew-pm","projectManagerIds":["ew-pm"]}'::jsonb),
  ('client_plan', 'plan-old', 'window-co', jsonb_build_object('id','plan-old','clientId','window-co','clientName','Window Co','name','Old plan','status','Ended',
    'startDate', d.today - 38, 'billingDay', 1, 'revision', 1, 'currency', 'MYR',
    'serviceItems', '[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":50000,"platforms":[]}]'::jsonb,
    'discountType','none','discountValue',0,'taxRateBps',0)),
  ('client_plan', 'plan-recent', 'window-co', jsonb_build_object('id','plan-recent','clientId','window-co','clientName','Window Co','name','Recent plan','status','Ended',
    'startDate', d.today - 37, 'billingDay', 1, 'revision', 1, 'currency', 'MYR',
    'serviceItems', '[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":50000,"platforms":[]}]'::jsonb,
    'discountType','none','discountValue',0,'taxRateBps',0)),
  ('service_cycle', 'month-old', 'plan-old', jsonb_build_object('id','month-old','clientId','window-co','clientName','Window Co','planId','plan-old','planRevision',1,
    'periodStart', d.today - 38, 'periodEnd', d.today - 8, 'status','Published','publishedAt','2026-01-01T00:00:00Z','currency','MYR','pricingSnapshotId','price-old',
    'serviceItems','[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":50000,"platforms":[]}]'::jsonb,'discountType','none','discountValue',0,'taxRateBps',0)),
  ('service_cycle', 'month-recent', 'plan-recent', jsonb_build_object('id','month-recent','clientId','window-co','clientName','Window Co','planId','plan-recent','planRevision',1,
    'periodStart', d.today - 37, 'periodEnd', d.today - 7, 'status','Published','publishedAt','2026-01-01T00:00:00Z','currency','MYR','pricingSnapshotId','price-recent',
    'serviceItems','[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":50000,"platforms":[]}]'::jsonb,'discountType','none','discountValue',0,'taxRateBps',0)),
  ('service_pricing_snapshot', 'price-old', 'month-old', '{"id":"price-old","clientId":"window-co","parentType":"service_cycle","parentId":"month-old","currency":"MYR","itemPrices":[{"serviceItemId":"reel","unitPriceMinor":50000}],"discountType":"none","discountValue":0,"taxRateBps":0,"subtotalMinor":50000,"discountMinor":0,"taxMinor":0,"totalMinor":50000}'::jsonb),
  ('service_pricing_snapshot', 'price-recent', 'month-recent', '{"id":"price-recent","clientId":"window-co","parentType":"service_cycle","parentId":"month-recent","currency":"MYR","itemPrices":[{"serviceItemId":"reel","unitPriceMinor":50000}],"discountType":"none","discountValue":0,"taxRateBps":0,"subtotalMinor":50000,"discountMinor":0,"taxMinor":0,"totalMinor":50000}'::jsonb)
) as t(entity_type, entity_id, parent_id, data);

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true);
$$;
create function pg_temp.row_data(p_id text) returns jsonb language sql as $$
  select data from public.aitask_entities where workspace_id = 'pgtap-edit-window' and entity_id = p_id;
$$;

-- The PM cannot change a month that ended more than 7 days ago.
select pg_temp.act_as('00000000-0000-0000-0000-000000009501');
set local role authenticated;
select throws_ok(format($$select public.aitask_update_service_month_dates('pgtap-edit-window', 'month-old', %L, %L)$$,
    (select today - 37 from ew_dates), (select today - 8 from ew_dates)),
  '23514', 'This month ended more than 7 days ago and is locked. Ask a super admin to change it.', 'a locked month keeps its dates');
select throws_ok($$select public.aitask_remove_service_month('pgtap-edit-window', 'month-old')$$,
  '23514', 'This month ended more than 7 days ago and is locked. Ask a super admin to change it.', 'a locked month cannot be removed');
select throws_ok($$select public.aitask_add_month_addon('pgtap-edit-window', 'month-old', '{"name":"Extra","unit":"post","quantity":1,"unitPriceMinor":100}')$$,
  '23514', 'This month ended more than 7 days ago and is locked. Ask a super admin to change it.', 'a locked month takes no add-on');
select throws_ok($$select public.aitask_remove_month_addon('pgtap-edit-window', 'month-old', 'any-addon')$$,
  '23514', 'This month ended more than 7 days ago and is locked. Ask a super admin to change it.', 'a locked month keeps its add-ons');

-- On the 7th day after it ends, the month can still be changed.
select lives_ok($$select public.aitask_add_month_addon('pgtap-edit-window', 'month-recent', '{"id":"late","name":"Extra","unit":"post","quantity":1,"unitPriceMinor":100}')$$,
  'a month that ended 7 days ago takes an add-on');
select lives_ok(format($$select public.aitask_update_service_month_dates('pgtap-edit-window', 'month-recent', %L, %L)$$,
    (select today - 36 from ew_dates), (select today - 7 from ew_dates)),
  'a month that ended 7 days ago can have its dates changed');
reset role;
select is(pg_temp.row_data('month-recent') ->> 'periodStart', (select (today - 36)::text from ew_dates), 'the month takes its new start date');

-- A super admin can still correct a locked month.
select pg_temp.act_as('00000000-0000-0000-0000-000000009502');
set local role authenticated;
select lives_ok(format($$select public.aitask_update_service_month_dates('pgtap-edit-window', 'month-old', %L, %L)$$,
    (select today - 37 from ew_dates), (select today - 8 from ew_dates)),
  'a super admin changes a locked month''s dates');
reset role;
select is(pg_temp.row_data('month-old') ->> 'periodStart', (select (today - 37)::text from ew_dates), 'the locked month takes the super admin''s correction');

select * from finish();
rollback;
