begin;
create extension if not exists pgtap with schema extensions;
select plan(73);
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
('payment-test','service_cycle','payment-cycle','{"id":"payment-cycle","clientId":"payment-co","clientName":"Payment Co","planId":"payment-plan","status":"Completed","serviceItems":[],"discountType":"none","discountValue":0,"taxRateBps":0}'),
('payment-test','service_pricing_snapshot','payment-price','{"id":"payment-price","clientId":"payment-co","parentType":"service_cycle","parentId":"payment-cycle","currency":"MYR","itemPrices":[],"totalMinor":9540}');
create function pg_temp.pay(amount bigint, identity text default gen_random_uuid()::text, payment_date text default '2026-01-01', command_id uuid default gen_random_uuid(), client text default 'payment-co', cycle text default 'payment-cycle') returns jsonb language sql as $$
select public.aitask_execute_payment_command('payment-test',command_id,'service_cycle_payment.record',jsonb_build_array(jsonb_build_object('kind','entity','entityType','service_cycle_payment','entityId',identity,'parentId',cycle,'action','insert','data',jsonb_build_object('id',identity,'cycleId',cycle,'clientId',client,'amountMinor',amount,'paymentDate',payment_date,'createdBy','forged','createdAt','1900-01-01'))),null)
$$;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000b901',true);
set local role authenticated;
insert into public.aitask_payment_followups(id,workspace_id,cycle_id,client_id,actor_id,next_date,note)
values(gen_random_uuid(),'payment-test','payment-cycle','payment-co','payment-pm','2027-01-10','Call back');
select is(public.aitask_get_pm_changes('payment-test','payment-co'),'[]'::jsonb,'no invented changes');
reset role;
create function pg_temp.review(input jsonb default '{}', key_id uuid default '33333333-3333-3333-3333-333333333333')
returns jsonb language sql as $$
  select public.aitask_review_invoice('payment-test',key_id,
    '{"client_id":"payment-co","cycle_id":"payment-cycle","revision":1,"gross_minor":9540,"credit_minor":0,"receipts":{},"invoice_no":"INV-001","terms":"14 days","issued_on":"2026-01-01","due_on":"2026-01-15","decision":"verified","document_path":"","reason":""}'::jsonb || input)
$$;
set local role authenticated;
select is(pg_temp.review()->>'actor_id','payment-pm','server stamps the reviewer');
select is(pg_temp.review()->>'revision','1','lost reply replays once');
select is(pg_temp.review('{}',gen_random_uuid())->>'code','CONFLICT','concurrent review cannot overwrite');
select is(pg_temp.review('{"revision":2,"due_on":"2025-12-29"}',gen_random_uuid())->>'code','VALIDATION','date range validated');
select is(pg_temp.review('{"revision":2,"gross_minor":1}',gen_random_uuid())->>'code','CONFLICT','stale charge cannot be verified');
select is(pg_temp.review('{"revision":2,"credit_minor":500}',gen_random_uuid())->>'code','VALIDATION','credit needs a reason');
reset role;
insert into public.aitask_entity_history(workspace_id,entity_type,entity_id,action,before_data,after_data)
values('payment-test','client_plan','payment-plan','update','{"clientId":"payment-co","name":"Original","secret":"hidden"}','{"clientId":"payment-co","name":"Revised"}');
set local role authenticated;
select is(public.aitask_get_pm_changes('payment-test','payment-co')->0->'changes',
  '[{"field":"name","before":"Original","after":"Revised"}]'::jsonb,'only whitelisted company changes returned');
select throws_ok($$insert into public.aitask_payment_followups(id,workspace_id,cycle_id,client_id,actor_id,note)
values(gen_random_uuid(),'payment-test','payment-cycle','payment-co','payment-staff','forged')$$,'42501',null,'cannot forge actor');
select is((select count(*)::int from public.aitask_payment_followups),1,'payment manager can read saved follow-up');
select is((select count(*)::integer from public.aitask_entities where workspace_id='payment-test' and entity_type='service_cycle_payment'),0,'old cycles have no invented receipts');
select is(pg_temp.pay(0)->>'code','VALIDATION','reject zero');
select is(pg_temp.pay(-1)->>'code','VALIDATION','reject negative');
select is(pg_temp.pay(9541)->>'code','VALIDATION','reject overpayment');
select is(pg_temp.pay(1,payment_date=>'2999-01-01')->>'code','VALIDATION','reject future date');
select is(pg_temp.pay(1,payment_date=>'2026-02-30')->>'code','VALIDATION','reject impossible date');
select is(pg_temp.pay(1,client=>'foreign')->>'code','FORBIDDEN','reject forged client');
select is(pg_temp.pay(2000,'first','2026-01-01','00000000-0000-0000-0000-00000000c901')->>'ok','true','first unequal instalment succeeds');
select is(pg_temp.pay(2000,'first','2026-01-01','00000000-0000-0000-0000-00000000c901')->>'replayed','true','lost response replays safely');
select is((select data->>'createdBy' from public.aitask_entities where entity_id='first' and workspace_id='payment-test'),'payment-pm','actor stamped on server');
select isnt((select data->>'createdAt' from public.aitask_entities where entity_id='first' and workspace_id='payment-test'),'1900-01-01','time stamped on server');
select is(pg_temp.pay(7540,'second')->>'ok','true','outstanding unequal instalment succeeds');
select is(pg_temp.pay(1)->>'code','VALIDATION','settled cycle rejects further payment');
select is((select sum((data->>'amountMinor')::integer)::integer from public.aitask_entities where workspace_id='payment-test' and entity_type='service_cycle_payment'),9540,'both receipts preserved');
select is((public.aitask_execute_payment_command('payment-test',gen_random_uuid(),'service_cycle_payment.void',jsonb_build_array(jsonb_build_object('kind','entity','entityType','service_cycle_payment','entityId','first','parentId','payment-cycle','action','update','expectedVersion',(select version from public.aitask_entities where workspace_id='payment-test' and entity_id='first'),'data',(select data||jsonb_build_object('voidReason','Wrong amount','voidedBy','forged','voidedAt','1900-01-01') from public.aitask_entities where workspace_id='payment-test' and entity_id='first'))),null)->>'ok'),'true','void correction succeeds');
select is(pg_temp.pay(2000,'replacement')->>'ok','true','replace voided amount');
select is((select count(*)::integer from public.aitask_entities where workspace_id='payment-test' and entity_type='service_cycle_payment'),3,'voided receipt retained');
reset role;
select is((select count(*)::integer from public.aitask_entity_history where workspace_id='payment-test' and entity_type='service_cycle_payment'),4,'append-only insert and void history retained');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000b902',true);
set local role authenticated;
select is((select count(*)::int from public.aitask_payment_followups),0,'follow-up hidden from 902');
select is(public.aitask_get_pm_changes('payment-test','payment-co'),'[]'::jsonb,'clients cannot read internal history');
select is(pg_temp.pay(1)->>'code','FORBIDDEN','client cannot record payments');
select is((select count(*)::integer from public.aitask_entities where workspace_id='payment-test' and entity_type='service_cycle_payment'),0,'client cannot read payment amounts');
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000b903',true);
set local role authenticated;
select is((select count(*)::int from public.aitask_payment_followups),0,'follow-up hidden from 903');
select is(pg_temp.pay(1)->>'code','FORBIDDEN','staff without capabilities cannot record');

reset role;
select set_config('request.jwt.claim.sub','',true);
insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-00000000b904','authenticated','authenticated','payment-no-price@aitask.local','',now(),'{}','{}',now(),now());
insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,department,departments,permissions)
values('payment-no-price','payment-test','00000000-0000-0000-0000-00000000b904','Limited PM','payment-no-price@aitask.local','Project Manager','Management',array['Management'],'{"manageClientPlans":true,"manageServiceCycles":true,"viewServicePrices":false}');
insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
('payment-test','client','hidden-co','{"id":"hidden-co","clientName":"Hidden Co","createdBy":"payment-no-price"}'),
('payment-test','client_plan','hidden-plan','{"id":"hidden-plan","clientId":"hidden-co","clientName":"Hidden Co","status":"Paused","name":"Hidden terms","startDate":"2026-01-01","billingDay":1}'),
('payment-test','service_pricing_snapshot','hidden-price','{"id":"hidden-price","clientId":"hidden-co","parentType":"client_plan","parentId":"hidden-plan","currency":"MYR","itemPrices":[],"totalMinor":9540}');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000b904',true);
set local role authenticated;
select is(pg_temp.pay(1)->>'code','FORBIDDEN','cycle manager without price access cannot record');
select is((select count(*)::integer from public.aitask_entities where workspace_id='payment-test' and entity_type='service_cycle_payment'),0,'cycle manager without prices cannot read receipts');
select is((public.aitask_execute_service_command('payment-test',gen_random_uuid(),'client_plan.manage',jsonb_build_array(jsonb_build_object(
'kind','entity','entityType','client_plan','entityId','hidden-revision','parentId','hidden-co','action','insert','expectedVersion',0,
'data','{"id":"hidden-revision","clientId":"hidden-co","clientName":"Hidden Co","name":"New name","status":"Draft","supersedesPlanId":"hidden-plan","startDate":"2027-01-01","billingDay":1,"revision":2,"currency":"MYR","serviceItems":[],"discountValue":0,"taxRateBps":0}'::jsonb)),null)->>'ok'),'true','plan manager can revise nonfinancial details while source stays paused');
reset role;
select is((select (data->>'totalMinor')::integer from public.aitask_entities where workspace_id='payment-test' and entity_type='service_pricing_snapshot' and data->>'parentId'='hidden-revision'),9540,'hidden revision pricing is copied on server without exposure or zeroing');

select set_config('request.jwt.claim.sub','',true);
update public.aitask_members set permissions='{"manageClientPlans":true,"manageServiceCycles":true,"viewServicePrices":true}' where id='payment-no-price';
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000b904',true);
set local role authenticated;
select is(pg_temp.pay(1)->>'code','FORBIDDEN','payment manager with prices cannot write outside client access');
reset role;
select set_config('request.jwt.claim.sub','',true);
insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
('payment-test','service_cycle','legacy-cycle','{"id":"legacy-cycle","clientId":"payment-co","clientName":"Payment Co","planId":"payment-plan","status":"Completed","serviceItems":[{"id":"legacy-item","quantity":1,"unitPriceMinor":0}],"discountType":"none","discountValue":0,"taxRateBps":0}'),
('payment-test','service_pricing_snapshot','legacy-price','{"id":"legacy-price","clientId":"payment-co","parentType":"service_cycle","parentId":"legacy-cycle","itemPrices":[{"serviceItemId":"legacy-item","unitPriceMinor":10000}],"discountType":"percent","discountValue":1000,"taxRateBps":600}');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000b901',true);
set local role authenticated;
select is(pg_temp.review('{"cycle_id":"legacy-cycle","invoice_no":"INV-LEGACY"}',gen_random_uuid())->>'gross_minor','9540','legacy review uses the same frozen amounts as payments');
select is(pg_temp.pay(9540,cycle=>'legacy-cycle')->>'ok','true','legacy charge resolves own frozen item prices, tax and discount');
select is(pg_temp.pay(1,cycle=>'legacy-cycle')->>'code','VALIDATION','legacy cycle balance cannot be exceeded');
select throws_ok($$insert into public.aitask_entities(workspace_id,entity_type,entity_id,parent_id,data) values('payment-test','service_cycle_payment','direct-forgery','payment-cycle','{"id":"direct-forgery","clientId":"payment-co","cycleId":"payment-cycle","amountMinor":1,"paymentDate":"2026-01-01"}')$$,'42501','permission denied for table aitask_entities','direct authenticated inserts cannot bypass command validation');
-- Reproduce the report's actual authenticated roles, without super-admin privileges.
reset role;
select set_config('request.jwt.claim.sub','',true);
update public.aitask_members set department='Account & Finance', departments=array['Account & Finance'],
  permissions='{"viewReports":true,"viewServicePrices":true,"viewAllServiceClients":true,"manageServiceCycles":false}'
where workspace_id='payment-test' and id='payment-staff';
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000b903',true);
set local role authenticated;
select is((select count(*)::int from public.aitask_payment_followups where workspace_id='payment-test'),1,'Finance can read authorized follow-ups');
select is(public.aitask_get_pm_changes('payment-test','payment-co'),'[]'::jsonb,'Finance cannot read PM-only history');
select throws_ok($$insert into public.aitask_payment_followups(id,workspace_id,cycle_id,client_id,actor_id,note)
values(gen_random_uuid(),'payment-test','payment-cycle','payment-co','payment-staff','read only')$$,'42501',null,'read-only Finance cannot add notes');
reset role;
select set_config('request.jwt.claim.sub','',true);
update public.aitask_members set is_super_admin=false,
  permissions='{"viewServicePrices":true,"manageServiceCycles":true}'
where workspace_id='payment-test' and id='payment-pm';
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000b901',true);
set local role authenticated;
select lives_ok($$insert into public.aitask_plan_renewals(id,workspace_id,plan_id,client_id,actor_id,revision,stage,expected_minor,term_end) values(gen_random_uuid(),'payment-test','payment-plan','payment-co','payment-pm',1,'review',12345,'2027-01-31')$$,'PM records a renewal');
select is((select expected_minor from public.aitask_plan_renewals),12345::bigint,'PM reads renewal amount');
select throws_ok($$insert into public.aitask_plan_renewals(id,workspace_id,plan_id,client_id,actor_id,revision,stage,expected_minor,term_end) values(gen_random_uuid(),'payment-test','payment-plan','payment-co','payment-pm',1,'review',12345,'2027-01-31')$$,'23505',null,'stale revision cannot overwrite');
select throws_ok($$insert into public.aitask_plan_renewals(id,workspace_id,plan_id,client_id,actor_id,revision,stage,expected_minor,term_end) values(gen_random_uuid(),'payment-test','payment-plan','payment-co','payment-staff',1,'review',12345,'2027-01-31')$$,'42501',null,'cannot impersonate another member');
select throws_ok($$insert into public.aitask_plan_renewals(id,workspace_id,plan_id,client_id,actor_id,revision,stage,expected_minor,term_end) values(gen_random_uuid(),'payment-test','payment-plan','hidden-co','payment-pm',1,'review',12345,'2027-01-31')$$,'42501',null,'cannot mix companies');
select throws_ok($$insert into public.aitask_plan_renewals(id,workspace_id,plan_id,client_id,actor_id,revision,stage,expected_minor,term_end) values(gen_random_uuid(),'payment-test','payment-plan','payment-co','payment-pm',2,'declined',12345,'2027-01-31')$$,'23514',null,'decline requires a reason and no forecast');
select lives_ok($$insert into public.aitask_payment_followups(id,workspace_id,cycle_id,client_id,actor_id,next_date,note)
values(gen_random_uuid(),'payment-test','payment-cycle','payment-co','payment-pm',null,'confirmed')$$,'ordinary PM can save a follow-up without a date');
select is((select count(*)::int from public.aitask_payment_followups where workspace_id='payment-test'),2,'ordinary PM can reload follow-ups');
select throws_ok($$insert into public.aitask_payment_followups(id,workspace_id,cycle_id,client_id,actor_id,note)
values(gen_random_uuid(),'payment-test','payment-cycle','hidden-co','payment-pm','mismatch')$$,'42501',null,'PM cannot mix another company with the billing cycle');
select lives_ok($$insert into public.aitask_payment_followups(id,workspace_id,cycle_id,client_id,actor_id,pic_id,promised_on,next_date,note)
values(gen_random_uuid(),'payment-test','payment-cycle','payment-co','payment-pm','payment-pm',current_date+2,current_date+1,'promised')$$,'PM can assign a collection and record dates');
insert into public.aitask_payment_followups(id,workspace_id,cycle_id,client_id,actor_id,note)
values(gen_random_uuid(),'payment-test','payment-cycle','payment-co','payment-pm','additional information');
select is((select count(*)::int from public.aitask_payment_followups where note in ('promised','additional information') and contact_made),1,'a note does not change the actual contact time');
select ok((select pic_id='payment-pm' and contact_status='promised' and promised_on=current_date+2 and next_date=current_date+1 from public.aitask_payment_followups where note='additional information'),'a note preserves the collection state');
select throws_ok($$insert into public.aitask_payment_followups(id,workspace_id,cycle_id,client_id,actor_id,pic_id,note)
values(gen_random_uuid(),'payment-test','payment-cycle','payment-co','payment-pm','payment-client','invalid')$$,'42501',null,'cannot assign a client');
insert into public.aitask_payment_followups(id,workspace_id,cycle_id,client_id,actor_id,clear_promise,clear_reminder,clear_pic,note)
values(gen_random_uuid(),'payment-test','payment-cycle','payment-co','payment-pm',true,true,true,'cleared');
select ok((select pic_id is null and promised_on is null and next_date is null and contact_status='contacted' from public.aitask_payment_followups where note='cleared'),'explicit clear works');
select ok((select promised_on=current_date+2 from public.aitask_payment_followups where note='promised'),'previous promise remains auditable');
select is(pg_temp.review()->>'code','FORBIDDEN','PM receipt access alone cannot verify');
reset role;
select set_config('request.jwt.claim.sub','',true);
update public.aitask_members set permissions='{"viewAllServiceClients":true,"viewServicePrices":true,"recordPayments":true,"verifyPayments":true,"manageServiceCycles":false}'
where workspace_id='payment-test' and id='payment-staff';
insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
('payment-test','service_cycle','finance-cycle','{"id":"finance-cycle","clientId":"payment-co","planId":"payment-plan","clientName":"Payment Co","status":"Published","serviceItems":[]}'),
('payment-test','service_pricing_snapshot','finance-price','{"id":"finance-price","clientId":"payment-co","parentType":"service_cycle","parentId":"finance-cycle","currency":"MYR","itemPrices":[],"totalMinor":9540}');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000b903',true);
set local role authenticated;
select is((select count(*)::int from public.aitask_plan_renewals),0,'Finance cannot see renewal details');
set local role authenticated;
select is(pg_temp.review('{"cycle_id":"finance-cycle"}',gen_random_uuid())->>'code','DUPLICATE','unique invoice number by workspace');
select is(pg_temp.review('{"cycle_id":"finance-cycle","invoice_no":"INV-002","credit_minor":540,"reason":"credit note"}',gen_random_uuid())->>'actor_id','payment-staff','finance can reconcile without plan rights');
select is(pg_temp.review('{"cycle_id":"finance-cycle","invoice_no":"INV-002","revision":2,"decision":"pending","credit_minor":9540,"reason":"proposal"}',gen_random_uuid())->>'decision','pending','draft credit retained for review');
reset role;
select is(private.aitask_cycle_payment_status('payment-test','finance-cycle'),'unpaid','pending credit cannot settle');
set local role authenticated;
select is(pg_temp.review('{"cycle_id":"finance-cycle","invoice_no":"INV-002","revision":3,"decision":"disputed","credit_minor":0,"reason":"review"}',gen_random_uuid())->>'decision','disputed','disputed revision saved');
select is(pg_temp.pay(9001,cycle=>'finance-cycle')->>'code','VALIDATION','payment respects credits');
select is(pg_temp.pay(9000,cycle=>'finance-cycle')->>'ok','true','finance can collect without plan management');
select is(pg_temp.review('{"cycle_id":"finance-cycle","invoice_no":"INV-002","revision":4}',gen_random_uuid())->>'code','CONFLICT','stale receipt set is refused');
reset role;
select is(private.aitask_cycle_payment_status('payment-test','finance-cycle'),'settled','credits settle a balance without claiming full cash payment');
select is((select count(*)::int from public.aitask_invoice_reviews where cycle_id='finance-cycle'),3,'all decisions retained');
select * from finish();
rollback;
