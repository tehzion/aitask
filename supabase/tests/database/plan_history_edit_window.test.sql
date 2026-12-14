begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

-- A past month can be edited until 7 days after it ends; after that an HOD
-- is refused, while a Project Manager can still change it (14 Dec 2026).
insert into public.aitask_workspaces(id, name) values ('pgtap-edit-window', 'Edit window');

insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
select id, 'authenticated', 'authenticated', email, '{}', '{}'
from (values
  ('00000000-0000-0000-0000-000000009501'::uuid, 'ew-pm@aitask.local'),
  ('00000000-0000-0000-0000-000000009502', 'ew-hod@aitask.local')
) as accounts(id, email);

insert into public.aitask_members(id, workspace_id, auth_user_id, name, email, role, department, departments, client_name)
values
  ('ew-pm', 'pgtap-edit-window', '00000000-0000-0000-0000-000000009501', 'Owner PM', 'ew-pm@aitask.local', 'Project Manager', 'Management', '{}', null),
  ('ew-hod', 'pgtap-edit-window', '00000000-0000-0000-0000-000000009502', 'Video HOD', 'ew-hod@aitask.local', 'HOD', 'Video Editor', array['Video Editor'], null);

-- month-old ended 8 days ago (locked for an HOD); month-recent ended 7 days ago (last day).
-- They belong to two plans so their dates can be moved without overlapping.
create temporary table ew_dates as
select (now() at time zone 'Asia/Kuala_Lumpur')::date as today;
-- The checks below read the dates while acting as a signed-in member.
grant select on ew_dates to authenticated;

insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
select 'pgtap-edit-window', t.entity_type, t.entity_id, t.parent_id, t.data from ew_dates d, lateral (values
  ('client', 'window-co', null::text, '{"id":"window-co","clientName":"Window Co","createdBy":"ew-pm"}'::jsonb),
  ('project', 'window-project', 'window-co', '{"id":"window-project","name":"Content","clientId":"window-co","clientName":"Window Co","createdBy":"ew-pm","projectManagerIds":["ew-pm"]}'::jsonb),
  ('task', 'hod-task', 'window-project', '{"id":"hod-task","title":"Edit reel","clientId":"window-co","clientName":"Window Co","projectId":"window-project","assignedTo":"ew-hod","createdBy":"ew-pm","department":"Video Editor","status":"In Progress","priority":"Medium","serviceType":"Video","isCompleted":false,"visibility":"internal"}'::jsonb),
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
  ('service_cycle', 'month-recent-prev', 'plan-recent', jsonb_build_object('id','month-recent-prev','clientId','window-co','clientName','Window Co','planId','plan-recent','planRevision',1,
    'periodStart', d.today - 68, 'periodEnd', d.today - 39, 'status','Published','publishedAt','2026-01-01T00:00:00Z','currency','MYR','pricingSnapshotId','price-recent-prev',
    'serviceItems','[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":50000,"platforms":[]}]'::jsonb,'discountType','none','discountValue',0,'taxRateBps',0)),
  ('service_pricing_snapshot', 'price-recent-prev', 'month-recent-prev', '{"id":"price-recent-prev","clientId":"window-co","parentType":"service_cycle","parentId":"month-recent-prev","currency":"MYR","itemPrices":[{"serviceItemId":"reel","unitPriceMinor":50000}],"discountType":"none","discountValue":0,"taxRateBps":0,"subtotalMinor":50000,"discountMinor":0,"taxMinor":0,"totalMinor":50000}'::jsonb),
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

-- The HOD cannot change a month that ended more than 7 days ago.
select pg_temp.act_as('00000000-0000-0000-0000-000000009502');
set local role authenticated;
select throws_ok(format($$select public.aitask_update_service_month_dates('pgtap-edit-window', 'month-old', %L, %L)$$,
    (select today - 37 from ew_dates), (select today - 8 from ew_dates)),
  '23514', 'This month ended more than 7 days ago and is locked. Ask a Project Manager to change it.', 'an HOD cannot change a locked month''s dates');
select throws_ok($$select public.aitask_remove_service_month('pgtap-edit-window', 'month-old')$$,
  '23514', 'This month ended more than 7 days ago and is locked. Ask a Project Manager to change it.', 'an HOD cannot remove a locked month');

-- On the 7th day after it ends, the HOD can still change it.
select lives_ok(format($$select public.aitask_update_service_month_dates('pgtap-edit-window', 'month-recent', %L, %L)$$,
    (select today - 36 from ew_dates), (select today - 7 from ew_dates)),
  'an HOD changes a month that ended 7 days ago');
-- Nor move a month's work into a locked month of the same plan when removing it.
select throws_ok($$select public.aitask_remove_service_month('pgtap-edit-window', 'month-recent', 'month-recent-prev')$$,
  '23514', 'This month ended more than 7 days ago and is locked. Ask a Project Manager to change it.', 'an HOD cannot move work into a locked month');
reset role;
select is(pg_temp.row_data('month-recent') ->> 'periodStart', (select (today - 36)::text from ew_dates), 'the month takes its new start date');
select is(pg_temp.row_data('month-old') ->> 'periodStart', (select (today - 38)::text from ew_dates), 'the locked month keeps its dates');

-- The Project Manager can still edit a past month after the 7 days.
select pg_temp.act_as('00000000-0000-0000-0000-000000009501');
set local role authenticated;
select lives_ok(format($$select public.aitask_update_service_month_dates('pgtap-edit-window', 'month-old', %L, %L)$$,
    (select today - 37 from ew_dates), (select today - 8 from ew_dates)),
  'the PM changes an old month''s dates');
select lives_ok($$select public.aitask_add_month_addon('pgtap-edit-window', 'month-old', '{"id":"late","name":"Extra","unit":"post","quantity":1,"unitPriceMinor":100}')$$,
  'the PM adds an add-on to an old month');
select lives_ok($$select public.aitask_remove_month_addon('pgtap-edit-window', 'month-old', 'late')$$,
  'the PM removes it again');
reset role;
select is(pg_temp.row_data('month-old') ->> 'periodStart', (select (today - 37)::text from ew_dates), 'the old month takes the PM''s correction');
select is(jsonb_array_length(pg_temp.row_data('month-old') -> 'serviceItems'), 1, 'the old month is back to its own services');

-- A removed month no longer holds its start date: the PM removes the old
-- month, and a new month can start on the same date (14 Dec 2026 review).
select pg_temp.act_as('00000000-0000-0000-0000-000000009501');
set local role authenticated;
select lives_ok($$select public.aitask_remove_service_month('pgtap-edit-window', 'month-old')$$, 'the PM removes the old month');
reset role;
select lives_ok($$insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
  select 'pgtap-edit-window', 'service_cycle', 'month-again', 'plan-old', jsonb_build_object('id','month-again','clientId','window-co','clientName','Window Co',
    'planId','plan-old','planRevision',1,'periodStart', today - 37, 'periodEnd', today - 8, 'status','Draft','currency','MYR',
    'serviceItems','[{"id":"reel","name":"Reel","unit":"video","quantity":1,"unitPriceMinor":50000,"platforms":[]}]'::jsonb,'discountType','none','discountValue',0,'taxRateBps',0)
  from ew_dates$$, 'a new month can start on a removed month''s start date');

select * from finish();
rollback;
