begin;
create extension if not exists pgtap with schema extensions;
select plan(27);
insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-00000000b901','authenticated','authenticated','payment-test@aitask.local','',now(),'{}','{}',now(),now()),
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-00000000b902','authenticated','authenticated','payment-client@aitask.local','',now(),'{}','{}',now(),now()),
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-00000000b903','authenticated','authenticated','payment-staff@aitask.local','',now(),'{}','{}',now(),now());
insert into public.aitask_workspaces(id,name) values('payment-test','Payment tests');
insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,department,departments,is_super_admin)
values('payment-pm','payment-test','00000000-0000-0000-0000-00000000b901','Payment PM','payment-test@aitask.local','Project Manager','Management',array['Management'],true),
('payment-client','payment-test','00000000-0000-0000-0000-00000000b902','Client','payment-client@aitask.local','Client','Client',array['Client'],false),
('payment-staff','payment-test','00000000-0000-0000-0000-00000000b903','Staff','payment-staff@aitask.local','Staff','Designer',array['Designer'],false);
insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
('payment-test','client','payment-co','{"id":"payment-co","clientName":"Payment Co","createdBy":"payment-pm"}'),
('payment-test','client_plan','payment-plan','{"id":"payment-plan","clientId":"payment-co","clientName":"Payment Co","status":"Active","contractEndDate":"2027-01-31","name":"Changed live terms"}'),
('payment-test','service_cycle','payment-cycle','{"id":"payment-cycle","clientId":"payment-co","clientName":"Payment Co","planId":"payment-plan","periodStart":"2026-01-01","status":"Completed","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0}'),
('payment-test','service_pricing_snapshot','payment-price','{"id":"payment-price","clientId":"payment-co","parentType":"service_cycle","parentId":"payment-cycle","currency":"MYR","itemPrices":[],"totalMinor":9540}');
insert into public.aitask_entities(workspace_id,entity_type,entity_id,parent_id,data) values
('payment-test','deliverable','d8','payment-cycle','{"id":"d8","clientId":"payment-co","cycleId":"payment-cycle","planId":"payment-plan","title":"Design","status":"Delivered","taskIds":[],"attachments":[]}');
select ok(private.aitask_missing_units('payment-test','payment-cycle','{"serviceItems":[{"id":"missing","quantity":2}]}'),'missing units block completion');
select ok(not private.aitask_missing_units('payment-test','payment-cycle','{"serviceItems":[]}'),'legacy months with no quantities retain their rules');
create function pg_temp.batch8() returns jsonb language sql as $$
  select '[{"cycle_id":"payment-cycle","client_id":"payment-co","period_start":"2026-01-01","receipts":{},"invoice_no":"H1","issued_on":"2026-01-01","due_on":"2026-01-31","credit_minor":40,"reason":"discount","gross_minor":9540,"cash_minor":1000,"payment_date":"2026-01-02","reference":"cash8"}]'::jsonb
$$;
update public.aitask_members set permissions='{"viewAllServiceClients":true,"viewServicePrices":true,"recordPayments":true,"verifyPayments":true,"manageServiceCycles":false}'
where workspace_id='payment-test' and id='payment-staff';
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000b903',true);
set local role authenticated;
select is(public.aitask_import_invoices('payment-test',gen_random_uuid(),pg_temp.batch8()||pg_temp.batch8())->>'code','CONFLICT','second row fails atomically');
select is((select count(*)::int from public.aitask_invoice_reviews),0,'failed batch rolled back reviews');
select is((select count(*)::int from public.aitask_entities where entity_type='service_cycle_payment'),0,'rolled back receipt');
select is(public.aitask_import_invoices('payment-test','12345678-1234-4321-8123-123456789000',pg_temp.batch8())->>'ok','true','verified historical import');
select is(public.aitask_import_invoices('payment-test','12345678-1234-4321-8123-123456789000',pg_temp.batch8())->>'replayed','true','lost response replay');
select is((select credit_minor from public.aitask_invoice_reviews),40::bigint,'approved credit');
select is((select count(*)::int from public.aitask_entities where entity_type='service_cycle_payment'),1,'only one receipt');
create function pg_temp.finance9() returns jsonb language sql as $$
 select public.aitask_finance_month('payment-test','2026-01',null,null,null)
$$;
select is(pg_temp.finance9()->>'ready','true','Finance may sign a verified period');
select is(public.aitask_finance_month('payment-test','2026-01',gen_random_uuid(),'{}','checked')->>'code','CONFLICT','stale preview rejected');
create temp table closing9 as select pg_temp.finance9()->'expected' as expected,gen_random_uuid() id;
select is(public.aitask_finance_month('payment-test','2026-01',id,expected,'checked')->>'ok','true','Finance signs reviewed months') from closing9;
select is(public.aitask_finance_month('payment-test','2026-01',id,expected,'checked')->>'ok','true','exact retry safe') from closing9;
select is(jsonb_array_length(pg_temp.finance9()->'history'),1,'retry does not duplicate');
select is(pg_temp.finance9()->>'current','true','current signature');
select is((select actor_id from public.aitask_invoice_reviews),'payment-staff','Finance actor is recorded');
select is(public.aitask_decide_month('payment-test',gen_random_uuid(),'{"action":"close","client_id":"payment-co"}')->>'code','FORBIDDEN','Finance cannot close months');
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000b901',true);
set local role authenticated;
select is(public.aitask_decide_month('payment-test',gen_random_uuid(),jsonb_build_object('action','reopen','reason','Client correction','client_id','payment-co','cycle_id','payment-cycle','before','Completed','version',(select version from public.aitask_entities where entity_id='payment-cycle'),'item','d8','itemVersion',(select version from public.aitask_entities where entity_id='d8')))->>'ok','true','reopen a delivered item and month together');
select is((select data->>'status' from public.aitask_entities where entity_id='payment-cycle'),'Published','month reopened');
select is((select count(*)::int from public.aitask_month_actions),1,'reason recorded');
create function pg_temp.mark8() returns jsonb language sql as $$
  select jsonb_build_object('action','duplicate','reason','Review','client_id','payment-co','cycle_id','payment-cycle','before','Published',
    'version',(select version from public.aitask_entities where entity_id='payment-cycle'),'item','d8','itemVersion',(select version from public.aitask_entities where entity_id='d8'))
$$;
select is(public.aitask_decide_month('payment-test',gen_random_uuid(),pg_temp.mark8())->>'code','CONFLICT','stale item history blocked');
select is(public.aitask_decide_month('payment-test',gen_random_uuid(),pg_temp.mark8()||jsonb_build_object('previous',(select id from public.aitask_month_actions)))->>'ok','true','classification follows latest history');
select is((select data->>'status' from public.aitask_entities where entity_id='d8'),'Ready','classification preserves delivery');
select lives_ok($$insert into public.aitask_plan_renewals(id,workspace_id,plan_id,client_id,actor_id,revision,stage,expected_minor,term_end,pic_id,next_date) values(gen_random_uuid(),'payment-test','payment-plan','payment-co','payment-pm',1,'review',12345,'2027-01-31','payment-pm','2027-01-12')$$,'owner and next date');
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000b902',true);
set local role authenticated;
select is(public.aitask_import_invoices('payment-test',gen_random_uuid(),pg_temp.batch8())->>'code','FORBIDDEN','client cannot import');
select is((select count(*)::int from public.aitask_month_actions),0,'no internal history exposed to clients');
select is(pg_temp.finance9()->>'code','FORBIDDEN','clients cannot read close history');
select * from finish();
rollback;
