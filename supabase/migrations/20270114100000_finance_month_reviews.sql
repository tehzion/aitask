-- Review snapshots are append-only. Late receipts invalidate the current sign-off
-- without preventing corrections or changing any service or payment record.
create table private.aitask_finance_month_reviews (
  workspace_id text not null references public.aitask_workspaces(id) on delete cascade,
  period text not null, revision int not null, actor_id text not null,
  request_id uuid not null unique, snapshot jsonb not null, note text not null,
  created_at timestamptz not null default now(),
  primary key(workspace_id,period,revision)
);
revoke all on private.aitask_finance_month_reviews from public,anon,authenticated;
alter table private.aitask_finance_month_reviews enable row level security;

create function private.aitask_finance_month(w text, period_key text, request_id uuid, expected jsonb, note_text text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor text:=private.aitask_member_id(w);
 last_entry private.aitask_finance_month_reviews%rowtype;
 snapshot_now jsonb;
 history jsonb;
 valid boolean;
begin
 if actor is null or not coalesce(private.aitask_member_role(w)<>'Client'
   and private.aitask_has_permission(w,'verifyPayments')
   and private.aitask_has_permission(w,'viewServicePrices')
   and (private.aitask_is_super_admin(w) or (private.aitask_member_role(w)='Staff' and private.aitask_has_permission(w,'viewAllServiceClients'))),false)
 then return jsonb_build_object('code','FORBIDDEN'); end if;
 if period_key is null or period_key !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then return jsonb_build_object('code','VALIDATION'); end if;
 if request_id is not null then
   perform 1 from public.aitask_workspaces where id=w for update;
 end if;
 select * into last_entry from private.aitask_finance_month_reviews where workspace_id=w and period=period_key order by revision desc limit 1;
 with cycles as (
   select e.entity_id cid,e.data cycle,r.id rid,r.gross_minor,r.credit_minor,r.decision,r.receipts,r.client_id customer
   from public.aitask_entities e
   left join lateral (select * from public.aitask_invoice_reviews i where i.workspace_id=w and i.cycle_id=e.entity_id order by revision desc limit 1) r on true
   where e.workspace_id=w and e.entity_type='service_cycle' and e.data->>'status' in ('Published','Completed')
     and left(e.data->>'periodStart',7)=period_key
 ), checked as (
   select c.*,private.aitask_invoice_gross(c.cycle,(select p.data from public.aitask_entities p where p.workspace_id=w
     and p.entity_type='service_pricing_snapshot' and p.data->>'parentType'='service_cycle'
     and p.data->>'parentId'=c.cid and p.data->>'clientId'=c.cycle->>'clientId' limit 1)) gross,
     (select coalesce(jsonb_object_agg(p.entity_id,p.data->>'voidedAt' is not null),'{}'::jsonb)
      from public.aitask_entities p where p.workspace_id=w and p.entity_type='service_cycle_payment' and p.data->>'cycleId'=c.cid) actual
   from cycles c
 )
 select coalesce(jsonb_object_agg(cid,jsonb_build_array(rid,gross,actual)),'{}'::jsonb),
   count(*)>0 and bool_and(coalesce(decision in ('verified','waived') and customer=cycle->>'clientId'
     and gross=gross_minor and actual=receipts,false))
 into snapshot_now,valid from checked;
 if request_id is not null then
   if last_entry.request_id=request_id and last_entry.actor_id=actor and last_entry.snapshot=expected->'rows' and last_entry.note=btrim(note_text)
     then return jsonb_build_object('ok',true,'id',request_id); end if;
   if not valid or period_key>=to_char(now() at time zone 'Asia/Kuala_Lumpur','YYYY-MM')
     or coalesce(length(btrim(note_text)),0) not between 1 and 500 then return jsonb_build_object('code','VALIDATION'); end if;
   if expected is distinct from jsonb_build_object('revision',coalesce(last_entry.revision,0),'rows',snapshot_now)
     or last_entry.snapshot=snapshot_now then return jsonb_build_object('code','CONFLICT'); end if;
   insert into private.aitask_finance_month_reviews(workspace_id,period,revision,actor_id,request_id,snapshot,note)
     values(w,period_key,coalesce(last_entry.revision,0)+1,actor,request_id,snapshot_now,btrim(note_text));
   return jsonb_build_object('ok',true,'id',request_id);
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('revision',r.revision,'at',r.created_at,'actor',r.actor_id,'note',r.note) order by r.revision desc),'[]'::jsonb)
   into history from private.aitask_finance_month_reviews r where workspace_id=w and period=period_key;
 return jsonb_build_object('ok',true,'history',history,'current',coalesce(valid and last_entry.snapshot=snapshot_now,false),
    'ready',valid and period_key<to_char(now() at time zone 'Asia/Kuala_Lumpur','YYYY-MM'),
    'expected',jsonb_build_object('revision',coalesce(last_entry.revision,0),'rows',snapshot_now));
exception when unique_violation then return jsonb_build_object('code','CONFLICT');
end $$;
create function public.aitask_finance_month(w text,period_key text,request_id uuid,expected jsonb,note_text text)
returns jsonb language sql security invoker set search_path='' as $$select private.aitask_finance_month(w,period_key,request_id,expected,note_text)$$;
revoke all on function public.aitask_finance_month(text,text,uuid,jsonb,text),private.aitask_finance_month(text,text,uuid,jsonb,text) from public,anon;
grant execute on function public.aitask_finance_month(text,text,uuid,jsonb,text),private.aitask_finance_month(text,text,uuid,jsonb,text) to authenticated;

-- Do not complete a published month merely because all *created* units shipped.
-- Existing completed history is left intact.
create function private.aitask_missing_units(w text,cid text,cycle jsonb)
returns boolean language sql stable set search_path='' as $$
 select exists (
   select 1 from jsonb_array_elements(case when jsonb_typeof(cycle->'serviceItems')='array' then cycle->'serviceItems' else '[]'::jsonb end) item
   where item->>'quantity' ~ '^[0-9]+$' and item->>'id' is not null
     and (item->>'quantity')::numeric > (
       select count(*) from public.aitask_entities d where d.workspace_id=w and d.entity_type='deliverable'
       and d.cycle_id=cid and d.data->>'serviceItemId'=item->>'id'
     )
 )
$$;
revoke all on function private.aitask_missing_units(text,text,jsonb) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION private.aitask_refresh_cycle_completion()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_cycle text:=coalesce(new.cycle_id,old.cycle_id); v_workspace text:=coalesce(new.workspace_id,old.workspace_id); v_status text;
begin
  if coalesce(new.entity_type,old.entity_type)<>'deliverable' or coalesce(v_cycle,'')='' then return coalesce(new,old); end if;
  select case
    when count(*)>0 and bool_and(data->>'status'='Delivered') and not exists (
      select 1 from public.aitask_entities c where c.workspace_id=v_workspace and c.entity_type='service_cycle'
      and c.entity_id=v_cycle and c.data->>'status'='Published'
      and private.aitask_missing_units(v_workspace,v_cycle,c.data)
    ) then 'Completed'
    when exists(select 1 from public.aitask_entities cycle where cycle.workspace_id=v_workspace and cycle.entity_type='service_cycle' and cycle.entity_id=v_cycle and cycle.data->>'status'='Completed') then 'Published'
    else null end into v_status
  from public.aitask_entities where workspace_id=v_workspace and entity_type='deliverable' and cycle_id=v_cycle;
  if v_status is not null then
    update public.aitask_entities set data=jsonb_set(jsonb_set(data,'{status}',to_jsonb(v_status)),'{updatedAt}',to_jsonb(now()::text))
      where workspace_id=v_workspace and entity_type='service_cycle' and entity_id=v_cycle and data->>'status' in ('Published','Completed') and data->>'status' is distinct from v_status;
  end if;
  return coalesce(new,old);
end; $function$;

CREATE OR REPLACE FUNCTION private.aitask_guard_service_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_old text := coalesce(old.data ->> 'status', 'Draft');
  v_new text := coalesce(new.data ->> 'status', 'Draft');
  v_command text := coalesce(current_setting('aitask.command_type', true), '');
begin
  if tg_op <> 'UPDATE' or v_new = v_old then return new; end if;

  if new.entity_type = 'service_cycle'
    and v_command in ('service_cycle.manage', 'deliverable.manage')
    and private.aitask_member_id(new.workspace_id) is not null then
    if not (
      (v_old = 'Draft' and v_new in ('Published', 'Cancelled'))
      or (v_old = 'Published' and v_new in ('Completed', 'Cancelled'))
      or (
        v_old = 'Completed' and v_new = 'Published'
        and exists (
          select 1 from public.aitask_entities deliverable
          where deliverable.workspace_id = new.workspace_id
            and deliverable.entity_type = 'deliverable'
            and deliverable.cycle_id = new.entity_id
            and coalesce(deliverable.data ->> 'status', 'Planned') <> 'Delivered'
        )
      )
    ) then
      raise check_violation using message = 'This cycle status transition is not allowed.';
    end if;
    if v_new = 'Completed' then
      if private.aitask_missing_units(new.workspace_id,new.entity_id,new.data) or not exists (
        select 1 from public.aitask_entities deliverable
        where deliverable.workspace_id = new.workspace_id
          and deliverable.entity_type = 'deliverable'
          and deliverable.cycle_id = new.entity_id
      ) or exists (
        select 1 from public.aitask_entities deliverable
        where deliverable.workspace_id = new.workspace_id
          and deliverable.entity_type = 'deliverable'
          and deliverable.cycle_id = new.entity_id
          and coalesce(deliverable.data ->> 'status', 'Planned') <> 'Delivered'
      ) then
        raise check_violation using message = 'Complete every required delivery before completing this cycle.';
      end if;
    end if;
  end if;

  if new.entity_type = 'client_plan' and v_command = 'client_plan.manage'
    and v_old = 'Active' and v_new = 'Draft'
    and private.aitask_member_id(new.workspace_id) is not null then
    if exists (
      select 1 from public.aitask_entities cycle
      where cycle.workspace_id = new.workspace_id
        and cycle.entity_type = 'service_cycle'
        and cycle.client_id = new.client_id
        and coalesce(cycle.data ->> 'status', 'Draft') <> 'Draft'
    ) then
      raise check_violation using message = 'Active plans with started cycles cannot return to Draft.';
    end if;
  end if;

  return new;
end;
$function$;
