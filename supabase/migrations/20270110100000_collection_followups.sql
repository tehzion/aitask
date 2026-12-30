-- Keep each contact immutable. Serialize updates on the corresponding month so
-- a note from another open tab cannot accidentally discard an earlier promise.
alter table public.aitask_payment_followups
  add column pic_id text,
  add column contact_made boolean not null default false,
  add column contact_status text check (contact_status in ('uncontacted','contacted','promised','disputed')),
  add column clear_pic boolean not null default false,
  add column clear_promise boolean not null default false,
  add column clear_reminder boolean not null default false;
grant insert(pic_id, contact_status, clear_pic, clear_promise, clear_reminder)
  on public.aitask_payment_followups to authenticated;

create function private.aitask_collection_contact()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  prior public.aitask_payment_followups%rowtype;
begin
  -- RLS still checks actor, role, price and exact company on the final row.
  perform 1 from public.aitask_entities
    where workspace_id=new.workspace_id and entity_type='service_cycle'
      and entity_id=new.cycle_id and data->>'clientId'=new.client_id for update;
  if not found then return new; end if;
  select * into prior from public.aitask_payment_followups
    where workspace_id=new.workspace_id and entity_type='service_cycle'
      and cycle_id=new.cycle_id and client_id=new.client_id
    order by created_at desc,id limit 1;
  new.created_at := clock_timestamp();
  new.contact_made := coalesce(new.contact_status in ('contacted','promised'),false)
    or new.promised_on is not null;
  if new.clear_pic then new.pic_id:=null;
  elsif new.pic_id is null then new.pic_id:=prior.pic_id;
  elsif not exists (
    select from public.aitask_members m where m.workspace_id=new.workspace_id and m.id=new.pic_id
    and (m.role='Project Manager' or (m.role='Staff' and coalesce(m.custom_role_id,'')<>'builtin-hod'
      and (m.department='Account & Finance' or 'Account & Finance'=any(m.departments))))
  ) then raise insufficient_privilege; end if;
  if new.clear_reminder then new.next_date:=null;
  else new.next_date:=coalesce(new.next_date,prior.next_date); end if;
  if new.clear_promise or new.contact_status in ('uncontacted','disputed') then
    new.promised_on:=null;
  elsif new.promised_on is not null then new.contact_status:='promised';
  else new.promised_on:=prior.promised_on; end if;
  new.contact_status:=coalesce(new.contact_status, prior.contact_status, case when prior.id is null then 'uncontacted' else 'contacted' end);
  if new.promised_on is null and new.contact_status='promised' then new.contact_status:='contacted'; end if;
  return new;
end;
$$;
revoke all on function private.aitask_collection_contact() from public,anon,authenticated;
create trigger aitask_collection_contact before insert on public.aitask_payment_followups
for each row execute function private.aitask_collection_contact();
