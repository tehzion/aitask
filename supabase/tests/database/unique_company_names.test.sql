begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- Two companies with one name lock the client out of the portal, so nobody may
-- create that situation. Pairs that already exist must keep working.
insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000009701','authenticated','authenticated','ucn-pm@aitask.local','',now(),'{}','{}',now(),now()),
('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000009702','authenticated','authenticated','ucn-pm2@aitask.local','',now(),'{}','{}',now(),now());
insert into public.aitask_workspaces(id,name) values ('pgtap-ucn','Unique names'), ('pgtap-ucn2','Other workspace');
insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,department,departments) values
('ucn-pm','pgtap-ucn','00000000-0000-0000-0000-000000009701','PM','ucn-pm@aitask.local','Project Manager','Management','{}'),
('ucn-pm2','pgtap-ucn','00000000-0000-0000-0000-000000009702','PM two','ucn-pm2@aitask.local','Project Manager','Management','{}');
insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
('pgtap-ucn','client','ucn-acme','{"id":"ucn-acme","clientName":"Acme Sdn Bhd","createdBy":"ucn-pm"}'),
('pgtap-ucn','client','ucn-free','{"id":"ucn-free","clientName":"Free Co","createdBy":"ucn-pm2"}'),
('pgtap-ucn','client','ucn-twin-a','{"id":"ucn-twin-a","clientName":"Twin","createdBy":"ucn-pm2"}'),
('pgtap-ucn','client','ucn-twin-b','{"id":"ucn-twin-b","clientName":"TWIN","createdBy":"ucn-pm2"}'),
('pgtap-ucn2','client','ucn-elsewhere','{"id":"ucn-elsewhere","clientName":"Elsewhere","createdBy":"someone"}');

create function pg_temp.create_company(p_id text, p_name text) returns jsonb language sql as $$
  select public.aitask_execute_command('pgtap-ucn', gen_random_uuid(), 'client.upsert', jsonb_build_array(jsonb_build_object(
    'kind','entity','action','insert','entityType','client','entityId',p_id,'parentId',null,'expectedVersion',0,
    'data',jsonb_build_object('id',p_id,'clientName',p_name,'createdBy','ucn-pm2'))), null);
$$;
create function pg_temp.edit_company(p_id text, p_patch jsonb) returns jsonb language sql security definer as $$
  select public.aitask_execute_command('pgtap-ucn', gen_random_uuid(), case when p_patch ? 'clientName' then 'client.rename' else 'client.upsert' end, jsonb_build_array(jsonb_build_object(
    'kind','entity','action','update','entityType','client','entityId',entity_id,'parentId',parent_id,'expectedVersion',version,
    'data',data || p_patch)), null)
  from public.aitask_entities where workspace_id='pgtap-ucn' and entity_type='client' and entity_id=p_id;
$$;
create function pg_temp.names(p_key text) returns bigint language sql security definer as $$
  select count(*) from public.aitask_entities where workspace_id='pgtap-ucn' and entity_type='client' and client_key=p_key;
$$;

select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000009702","role":"authenticated"}',true),
       set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000009702',true),
       set_config('request.jwt.claim.role','authenticated',true);
set local role authenticated;

create temp table r as select pg_temp.create_company('ucn-copy','Acme Sdn Bhd') v;
select is((select v->>'ok' from r),'false','a name used by a company the PM cannot see is refused');
select is((select v->>'error' from r),'Another company already uses that name.','the refusal says why');
select is(pg_temp.names('acme sdn bhd'),1::bigint,'no second company was saved');
select is((pg_temp.create_company('ucn-copy2','  ACME   sdn bhd '))->>'ok','false','capitals and extra spaces do not get around it');
select is((pg_temp.create_company('ucn-new','Acme Two'))->>'ok','true','a different name is accepted');
select is((pg_temp.create_company('ucn-other','Elsewhere'))->>'ok','true','a name used in another workspace is accepted');
select is((pg_temp.edit_company('ucn-free','{"clientName":"acme sdn bhd"}'))->>'error','Another company already uses that name.','a rename onto a used name is refused');
select is((pg_temp.edit_company('ucn-free','{"clientName":"FREE CO"}'))->>'ok','true','a company can change the capitals of its own name');
select is((pg_temp.edit_company('ucn-free','{"phone":"0123"}'))->>'ok','true','other details still save');
select is((pg_temp.edit_company('ucn-twin-a','{"phone":"0123"}'))->>'ok','true','an existing pair can still be edited');
select is((pg_temp.edit_company('ucn-twin-b','{"clientName":"Twin Two"}'))->>'ok','true','an existing pair can be separated by a rename');
select is(pg_temp.names('twin'),1::bigint,'one company keeps the old name');

select * from finish();
rollback;
