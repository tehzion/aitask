begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select '00000000-0000-0000-0000-000000000000', ('00000000-0000-0000-0000-0000000088' || n)::uuid, 'authenticated','authenticated','link-'||n||'@aitask.local','',now(),'{}','{}',now(),now()
from unnest(array['01','02','03']) n;
insert into public.aitask_workspaces(id,name) values('pgtap-link','Client login link');
insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
  ('pgtap-link','client','lk-co','{"id":"lk-co","clientName":"Old Name","createdBy":"link-pm","createdAt":"2026-10-01"}'),
  ('pgtap-link','client','lk-other','{"id":"lk-other","clientName":"Other Co","createdBy":"link-pm","createdAt":"2026-10-01"}');
insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,department,departments,client_name,permissions,is_super_admin) values
  ('link-boss','pgtap-link','00000000-0000-0000-0000-000000008801','Boss','link-01@aitask.local','Project Manager','Management','{Management}',null,'{}',true),
  ('link-pm','pgtap-link','00000000-0000-0000-0000-000000008802','PM','link-02@aitask.local','Project Manager','Management','{Management}',null,'{}',false),
  ('link-client','pgtap-link','00000000-0000-0000-0000-000000008803','Client','link-03@aitask.local','Client','Client','{Client}',' old name ','{}',false),
  ('link-early','pgtap-link',null,'Early client','link-04@aitask.local','Client','Client','{Client}','Later Co','{}',false);

create function pg_temp.sign_in(p_last text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', case when p_last = '' then '' else '00000000-0000-0000-0000-0000000088' || p_last end, true),
    set_config('request.jwt.claim.role', case when p_last = '' then '' else 'authenticated' end, true);
$$;
create function pg_temp.save(p_last text, p_ops jsonb) returns text language plpgsql as $$
declare v jsonb;
begin
  perform pg_temp.sign_in(p_last);
  v := public.aitask_execute_command('pgtap-link', gen_random_uuid(), 'workspace.patch', p_ops, null);
  perform pg_temp.sign_in('');
  return coalesce(v->>'error', 'saved');
end;
$$;
create function pg_temp.rename_op(p_name text) returns jsonb language sql as $$
  select jsonb_build_object('kind','entity','action','update','entityType','client','entityId','lk-co','expectedVersion',version,
    'data',data || jsonb_build_object('clientName',p_name)) from public.aitask_entities where workspace_id='pgtap-link' and entity_id='lk-co';
$$;
create function pg_temp.login() returns text language sql as $$
  select concat_ws('|', client_id, client_name) from public.aitask_members where id='link-client';
$$;
create function pg_temp.portal() returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.sign_in('03');
  v := public.aitask_read_client_portal('pgtap-link')->'clients'->0->>'clientName';
  perform pg_temp.sign_in('');
  return v;
exception when insufficient_privilege then
  perform pg_temp.sign_in('');
  return sqlerrm;
end;
$$;

select is(pg_temp.login(), 'lk-co| old name ', 'a new client login is linked to its company');
select is((select client_id from public.aitask_members where id='link-pm'), null, 'team members have no company link');

-- A PM's save carries the company only: the PM may not write member rows.
select is(pg_temp.save('02', jsonb_build_array(pg_temp.rename_op('New Name'))), 'saved', 'a PM can rename the company');
select is(pg_temp.login(), 'lk-co|New Name', 'the client login follows the rename');
select is(pg_temp.portal(), 'New Name', 'the client can still open the portal');

-- Boss Koo's save carries the member first, then the company.
select is(pg_temp.save('01', (select jsonb_build_array(jsonb_build_object('kind','member','action','update','entityType','member','entityId',id,
    'expectedVersion',version,'data',to_jsonb(m) || '{"client_name":"Third Name"}')) from public.aitask_members m where id='link-client')
  || jsonb_build_array(pg_temp.rename_op('Third Name'))), 'saved', 'Boss Koo can rename the company and its login together');
select is(pg_temp.login(), 'lk-co|Third Name', 'the link survives that rename');

-- The link cannot be chosen by the person who signs in.
select pg_temp.sign_in('03');
set local role authenticated;
select throws_ok($$update public.aitask_members set client_id='lk-other' where id='link-client'$$, '42501', null, 'a client cannot write their login directly');
reset role;
update public.aitask_members set client_id='lk-other' where id='link-client';
select pg_temp.sign_in('');
select is(pg_temp.login(), 'lk-co|Third Name', 'a given link is ignored: the database works it out');
select pg_temp.sign_in('02');
select throws_ok($$update public.aitask_members set client_name='Other Co' where id='link-client'$$, '23514', null, 'a PM still cannot edit a login directly');
select pg_temp.sign_in('');

update public.aitask_members set client_name='Other Co' where id='link-client';
select is(pg_temp.login(), 'lk-other|Other Co', 'moving a login to another company moves its link');

insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
  ('pgtap-link','client','lk-later','{"id":"lk-later","clientName":"Later Co","createdBy":"link-pm","createdAt":"2026-10-01"}');
select is((select client_id from public.aitask_members where id='link-early'), 'lk-later', 'a login made before its company is linked once the company exists');

-- Two companies with one name (possible in old data): never guess.
insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
  ('pgtap-link','client','lk-twin','{"id":"lk-twin","clientName":"Later Co","createdBy":"link-pm","createdAt":"2026-10-01"}');
insert into public.aitask_members(id,workspace_id,name,email,role,department,departments,client_name,permissions,is_super_admin) values
  ('link-twin','pgtap-link','Twin','link-05@aitask.local','Client','Client','{Client}','Later Co','{}',false);
select is((select client_id from public.aitask_members where id='link-twin'), null, 'a login is not linked when two companies share the name');

select * from finish();
rollback;
