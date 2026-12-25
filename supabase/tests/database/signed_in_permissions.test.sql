begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select '00000000-0000-0000-0000-000000000000',('00000000-0000-0000-0000-00000000'||n)::uuid,'authenticated','authenticated','sip-'||n||'@aitask.local','',now(),'{}','{}',now(),now()
from unnest(array['9901','9902','9903','9904']) n;
insert into public.aitask_workspaces(id,name) values('pgtap-sip','Signed-in permissions');
set local session_replication_role = replica;
insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,client_name,client_id,department,departments,permissions,is_super_admin) values
  ('sip-staff','pgtap-sip','00000000-0000-0000-0000-000000009901','Staff','sip-9901@aitask.local','Staff',null,null,'Designer','{Designer}','{}',false),
  ('sip-client','pgtap-sip','00000000-0000-0000-0000-000000009902','Customer','sip-9902@aitask.local','Client','Acme','sip-acme','Client','{Client}','{}',false),
  ('sip-pm','pgtap-sip','00000000-0000-0000-0000-000000009903','PM','sip-9903@aitask.local','Project Manager',null,null,'Management','{Management}','{}',false),
  ('sip-hod','pgtap-sip','00000000-0000-0000-0000-000000009904','HOD','sip-9904@aitask.local','HOD',null,null,'Designer','{Designer}','{}',false);
insert into public.aitask_entities(workspace_id,entity_type,entity_id,parent_id,client_id,client_key,created_by,assigned_to,data) values
  ('pgtap-sip','client','sip-acme',null,'sip-acme','acme','sip-pm',null,'{"id":"sip-acme","clientName":"Acme","createdBy":"sip-pm"}'),
  ('pgtap-sip','client','sip-rival',null,'sip-rival','rival','sip-pm',null,'{"id":"sip-rival","clientName":"Rival","createdBy":"sip-pm","phone":"PRIVATE"}'),
  ('pgtap-sip','client','sip-own',null,'sip-own','hod company','sip-hod',null,'{"id":"sip-own","clientName":"HOD Company","createdBy":"sip-hod"}'),
  ('pgtap-sip','service_pricing_snapshot','sip-price',null,'sip-rival','','sip-pm',null,'{"id":"sip-price","clientId":"sip-rival","totalMinor":"PRIVATE"}'),
  ('pgtap-sip','task','sip-t1',null,'sip-acme','acme','sip-pm','sip-staff','{"id":"sip-t1","title":"Banner","description":"","serviceType":"Design","clientId":"sip-acme","clientName":"Acme","createdBy":"sip-pm","assignedTo":"sip-staff","assignedBy":"sip-pm","department":"Designer","visibility":"client-visible","status":"In Progress","priority":"Medium","completionPercentage":20,"isCompleted":false}'),
  ('pgtap-sip','task','sip-t2',null,'sip-acme','acme','sip-pm','sip-pm','{"id":"sip-t2","title":"Internal","clientId":"sip-acme","clientName":"Acme","createdBy":"sip-pm","assignedTo":"sip-pm","department":"Management","visibility":"internal","status":"In Progress"}'),
  ('pgtap-sip','task','sip-t3',null,'sip-rival','rival','sip-pm','sip-pm','{"id":"sip-t3","title":"PRIVATE","clientId":"sip-rival","clientName":"Rival","createdBy":"sip-pm","assignedTo":"sip-pm","department":"Management","visibility":"internal","status":"In Progress"}'),
  ('pgtap-sip','task','sip-t4',null,'sip-own','hod company','sip-hod','sip-hod','{"id":"sip-t4","title":"Own work","description":"","serviceType":"Design","clientId":"sip-own","clientName":"HOD Company","createdBy":"sip-hod","assignedTo":"sip-hod","assignedBy":"sip-hod","department":"Designer","visibility":"internal","status":"In Progress","priority":"Medium","completionPercentage":20,"isCompleted":false}'),
  ('pgtap-sip','comment','sip-c-pm','sip-t1',null,'','sip-pm',null,'{"id":"sip-c-pm","taskId":"sip-t1","userId":"sip-pm","text":"original"}'),
  ('pgtap-sip','approval','sip-a-client','sip-t1',null,'','sip-client',null,'{"id":"sip-a-client","taskId":"sip-t1","userId":"sip-client","status":"Rejected","note":"no"}');
set local session_replication_role = origin;

create function pg_temp.op(a text,t text,i text,p text,v bigint,d jsonb) returns jsonb language sql as $$
  select jsonb_build_object('kind','entity','action',a,'entityType',t,'entityId',i,'parentId',p,'expectedVersion',v,'data',d) $$;
create function pg_temp.stored(i text) returns jsonb language sql as $$
  select data from public.aitask_entities where workspace_id='pgtap-sip' and entity_id=i $$;
create function pg_temp.ver(i text) returns bigint language sql as $$
  select version from public.aitask_entities where workspace_id='pgtap-sip' and entity_id=i $$;
create function pg_temp.act(n text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000'||n,true);
  perform set_config('request.jwt.claims',json_build_object('sub','00000000-0000-0000-0000-00000000'||n,'role','authenticated')::text,true);
end $$;
create function pg_temp.run(n text,t text,variadic ops jsonb[]) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform pg_temp.act(n);
  execute 'set local role authenticated';
  v := public.aitask_execute_command('pgtap-sip',gen_random_uuid(),t,to_jsonb(ops));
  execute 'reset role';
  return v;
end $$;
create function pg_temp.run_service(n text,four boolean,ops jsonb) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform pg_temp.act(n);
  execute 'set local role authenticated';
  if four then v := public.aitask_execute_service_command('pgtap-sip',gen_random_uuid(),'service_cycle.manage',ops);
  else v := public.aitask_execute_service_command('pgtap-sip',gen_random_uuid(),'service_cycle.manage',ops,null::bigint); end if;
  execute 'reset role';
  return v;
end $$;

-- An out-of-date save gets the newer record back only when the person may change it.
create temp table replies as
select 'staff' who, pg_temp.run('9901','workspace.patch',pg_temp.op('update','task','sip-t3',null,99,'{}')) r
union all select 'client', pg_temp.run('9902','workspace.patch',pg_temp.op('update','client','sip-rival',null,99,'{}'))
union all select 'insert', pg_temp.run('9901','workspace.patch',pg_temp.op('insert','client','sip-rival',null,0,'{}'))
union all select 'worker', pg_temp.run('9901','task.update',pg_temp.op('update','task','sip-t1',null,99,pg_temp.stored('sip-t1')))
union all select 'pm', pg_temp.run('9903','workspace.patch',pg_temp.op('update','client','sip-rival',null,99,pg_temp.stored('sip-rival')))
union all select 'service4', pg_temp.run_service('9901',true,jsonb_build_array(pg_temp.op('update','service_pricing_snapshot','sip-price',null,99,'{}')))
union all select 'service5', pg_temp.run_service('9901',false,jsonb_build_array(pg_temp.op('update','service_pricing_snapshot','sip-price',null,99,'{}')));
select ok((select r::text not like '%PRIVATE%' and r->>'ok'='false' from replies where who='staff'), 'staff get no copy of a task they cannot open');
select ok((select r::text not like '%PRIVATE%' and r->>'ok'='false' from replies where who='client'), 'a client gets no copy of another company');
select ok((select r::text not like '%PRIVATE%' and r->>'ok'='false' from replies where who='insert'), 'reusing an ID gives no copy either');
select ok((select r::text not like '%PRIVATE%' and r->>'ok'='false' from replies where who='service4'), 'staff get no copy of a price');
select ok((select r::text not like '%PRIVATE%' and r->>'ok'='false' from replies where who='service5'), 'staff get no copy of a price from the newer command');
select is((select r#>>'{conflict,current,title}' from replies where who='worker'), 'Banner', 'the worker still gets the newer copy of their own task');
select is((select r#>>'{conflict,current,clientName}' from replies where who='pm'), 'Rival', 'the project manager still gets the newer copy of their company');

-- Comments and decisions carry the name of the person who wrote them.
select is(pg_temp.run('9901','comment.add',pg_temp.op('insert','comment','sip-c1','sip-t1',0,'{"id":"sip-c1","taskId":"sip-t1","createdBy":"sip-staff","userId":"sip-pm","text":"x"}'))->>'ok','false','a comment cannot name another author');
select is(pg_temp.run('9901','approval.review',pg_temp.op('insert','approval','sip-a1','sip-t1',0,'{"id":"sip-a1","taskId":"sip-t1","createdBy":"sip-staff","userId":"sip-client","status":"Approved"}'))->>'ok','false','a decision cannot name another author');
select is(pg_temp.run('9901','workspace.patch',pg_temp.op('update','comment','sip-c-pm','sip-t1',1,'{"id":"sip-c-pm","taskId":"sip-t1","createdBy":"sip-staff","userId":"sip-pm","text":"changed"}'))->>'ok','false','another person''s comment cannot be changed');
select is(pg_temp.run('9901','workspace.patch',pg_temp.op('delete','approval','sip-a-client','sip-t1',1,'{"createdBy":"sip-staff"}'))->>'ok','false','another person''s decision cannot be deleted');
select is(pg_temp.stored('sip-c-pm')->>'text','original','the comment is unchanged');
select is(pg_temp.run('9901','comment.add',pg_temp.op('insert','comment','sip-c2','sip-t1',0,'{"id":"sip-c2","taskId":"sip-t1","userId":"sip-staff","text":"mine"}'))->>'ok','true','a person can still comment as themselves');
select is(pg_temp.run('9901','workspace.patch',pg_temp.op('update','comment','sip-c2','sip-t1',pg_temp.ver('sip-c2'),'{"id":"sip-c2","taskId":"sip-t1","userId":"sip-staff","text":"edited"}'))->>'ok','true','a person can still edit their own comment');
select is(pg_temp.run('9901','workspace.patch',pg_temp.op('delete','comment','sip-c2','sip-t1',pg_temp.ver('sip-c2'),'{}'))->>'ok','true','a person can still delete their own comment');

-- Clients comment only on work that is shared with them.
select is(pg_temp.run('9902','comment.add',pg_temp.op('insert','comment','sip-c3','sip-t2',0,'{"id":"sip-c3","taskId":"sip-t2","userId":"sip-client","text":"hi"}'))->>'ok','false','a client cannot comment on internal work');
select is(pg_temp.run('9902','comment.add',pg_temp.op('insert','comment','sip-c4','sip-t1',0,'{"id":"sip-c4","taskId":"sip-t1","userId":"sip-client","text":"hi"}'))->>'ok','true','a client can still comment on shared work');

-- A task stays with its company.
select is(pg_temp.run('9901','task.update',pg_temp.op('update','task','sip-t1',null,pg_temp.ver('sip-t1'),pg_temp.stored('sip-t1')||'{"clientId":"sip-rival","clientName":"Rival"}'))->>'ok','false','staff cannot move a task to another company');
select is(pg_temp.run('9901','task.update',pg_temp.op('update','task','sip-t1',null,pg_temp.ver('sip-t1'),pg_temp.stored('sip-t1')||'{"clientId":"sip-rival"}'))->>'ok','false','changing only the company ID is refused too');
select is(pg_temp.run('9901','task.update',pg_temp.op('update','task','sip-t1',null,pg_temp.ver('sip-t1'),pg_temp.stored('sip-t1')||'{"clientName":"Rival"}'))->>'ok','false','changing only the company name is refused too');
select is(pg_temp.stored('sip-t1')->>'clientName','Acme','the task is still with its company');
select is(pg_temp.run('9901','task.update',pg_temp.op('update','task','sip-t1',null,pg_temp.ver('sip-t1'),pg_temp.stored('sip-t1')||'{"completionPercentage":40}'))->>'ok','true','staff can still update their own task');
select is(pg_temp.run('9904','task.create',pg_temp.op('insert','task','sip-n1',null,0,pg_temp.stored('sip-t4')||'{"id":"sip-n1","title":"New","clientId":"sip-rival","clientName":"Rival"}'))->>'error','This company is outside your portfolio.','a department lead cannot start a task for a company they cannot open');
select is(pg_temp.run('9904','task.create',pg_temp.op('insert','task','sip-n2',null,0,pg_temp.stored('sip-t4')||'{"id":"sip-n2","title":"New","completionPercentage":0,"status":"Pending"}'))->>'ok','true','a department lead can still start a task for their own company');
-- Renaming the company carries its tasks along; the same change on its own is refused.
select pg_temp.act('9901');
select set_config('aitask.client_renames','{"acme new":"acme"}',true);
select lives_ok($$update public.aitask_entities set data=data||'{"clientName":"Acme New"}' where workspace_id='pgtap-sip' and entity_id='sip-t1'$$,'a task takes its company''s new name during a rename');
select set_config('aitask.client_renames','{}',true);
select throws_ok($$update public.aitask_entities set data=data||'{"clientName":"Acme Other"}' where workspace_id='pgtap-sip' and entity_id='sip-t1'$$,'23514','You do not have permission to change the client.','a task cannot change company name outside a rename');

-- The profile email follows the sign-in email.
select pg_temp.act('9901');
select throws_ok($$update public.aitask_members set email='sip-9903@aitask.local' where workspace_id='pgtap-sip' and id='sip-staff'$$,'23514','Change your sign-in email first. Your profile email follows it.','a member cannot take another email');
select lives_ok($$update public.aitask_members set name='Staff Two' where workspace_id='pgtap-sip' and id='sip-staff'$$,'a member can still update their own profile');
select ok(not has_table_privilege('authenticated','public.aitask_tutorial_feedback','truncate'),'signed-in people cannot empty the feedback table');
select ok(not has_function_privilege('authenticated','private.aitask_conflict_current(text,text,text,text,jsonb)','execute'),'the helper is not open to signed-in people');

select * from finish();
rollback;
