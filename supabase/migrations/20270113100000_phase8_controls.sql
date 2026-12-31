-- Import new invoices only. Keep the existing receipt and review routines authoritative.
create table private.aitask_import_batches (
  workspace_id text not null references public.aitask_workspaces(id) on delete cascade,
  actor_id text not null, batch_id uuid not null, payload jsonb not null,
  created_at timestamptz not null default now(),
  primary key(workspace_id,actor_id,batch_id)
);
revoke all on private.aitask_import_batches from public,anon,authenticated;

create function private.aitask_import_invoices(w text, batch uuid, items jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor text:=private.aitask_member_id(w);
  old_batch jsonb; item jsonb; receipt_id text; ids jsonb; result jsonb;
  cid text; customer text; cash bigint; ref text; row_no int:=0; failure text:='VALIDATION';
begin
  if actor is null or not coalesce(private.aitask_member_role(w)<>'Client'
      and private.aitask_has_permission(w,'verifyPayments')
      and private.aitask_has_permission(w,'viewServicePrices'),false)
    then return jsonb_build_object('code','FORBIDDEN'); end if;
  if batch is null or jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) not between 1 and 200
    then return jsonb_build_object('code','VALIDATION'); end if;
  perform 1 from public.aitask_workspaces where id=w for update;
  select payload into old_batch from private.aitask_import_batches
    where workspace_id=w and actor_id=actor and batch_id=batch;
  if found then
    if old_batch=items then return jsonb_build_object('ok',true,'batch',batch,'replayed',true); end if;
    return jsonb_build_object('code','CONFLICT');
  end if;
  for item in select value from jsonb_array_elements(items) loop
    row_no:=row_no+1;
    cid:=item->>'cycle_id'; customer:=item->>'client_id';
    cash:=(item->>'cash_minor')::bigint; ref:=btrim(item->>'reference');
    ids:=item->'receipts';
    if not coalesce(private.aitask_can_access_service_client(w,customer),false)
      then failure:='FORBIDDEN'; raise check_violation; end if;
    if not exists(select 1 from public.aitask_entities where workspace_id=w and entity_type='service_cycle'
      and entity_id=cid and data->>'clientId'=customer and data->>'status' in ('Published','Completed')
      and data->>'periodStart'=item->>'period_start')
      or exists(select 1 from public.aitask_invoice_reviews where workspace_id=w and cycle_id=cid)
      or ids is distinct from (select coalesce(jsonb_object_agg(entity_id,data->>'voidedAt' is not null),'{}'::jsonb)
        from public.aitask_entities where workspace_id=w and entity_type='service_cycle_payment' and data->>'cycleId'=cid)
      then failure:='CONFLICT'; raise check_violation; end if;
    if cash is null or cash<0 or nullif(btrim(item->>'invoice_no'),'') is null
      or (cash>0 and nullif(ref,'') is null) then raise check_violation; end if;
    if cash>0 then
      if exists(select 1 from public.aitask_entities where workspace_id=w and entity_type='service_cycle_payment'
        and data->>'voidedAt' is null and (lower(btrim(data->>'reference'))=lower(ref)
          or (data->>'clientId'=customer and data->>'paymentDate'=item->>'payment_date'
          and data->>'amountMinor'=cash::text))) then failure:='DUPLICATE'; raise check_violation; end if;
      receipt_id:=gen_random_uuid()::text;
      result:=public.aitask_execute_payment_command(w,gen_random_uuid(),'service_cycle_payment.record',
        jsonb_build_array(jsonb_build_object('kind','entity','entityType','service_cycle_payment',
          'action','insert','entityId',receipt_id,'parentId',cid,'data',jsonb_build_object(
          'id',receipt_id,'cycleId',cid,'clientId',customer,'amountMinor',cash,
          'paymentDate',item->>'payment_date','reference',ref))),null);
      if result->>'ok' is distinct from 'true' then failure:=coalesce(result->>'code','VALIDATION'); raise check_violation; end if;
      ids:=ids||jsonb_build_object(receipt_id,false);
    end if;
    result:=private.aitask_review_invoice(w,gen_random_uuid(),jsonb_build_object(
      'cycle_id',cid,'client_id',customer,'revision',1,'invoice_no',item->>'invoice_no',
      'issued_on',item->>'issued_on','due_on',item->>'due_on','terms','Import '||batch::text,
      'reason',coalesce(item->>'reason',''),'document_path','','decision','verified',
      'credit_minor',(item->>'credit_minor')::bigint,'gross_minor',(item->>'gross_minor')::bigint,'receipts',ids));
    if result->>'id' is null then failure:=coalesce(result->>'code','VALIDATION'); raise check_violation; end if;
  end loop;
  insert into private.aitask_import_batches(workspace_id,actor_id,batch_id,payload) values(w,actor,batch,items);
  return jsonb_build_object('ok',true,'batch',batch);
-- A failed command must roll back every earlier command, including receipt and audit writes.
exception when integrity_constraint_violation or data_exception then
  return jsonb_build_object('code',failure,'row',row_no);
end $$;
create function public.aitask_import_invoices(w text,batch uuid,items jsonb)
returns jsonb language sql security invoker set search_path='' as $$select private.aitask_import_invoices(w,batch,items)$$;
revoke all on function public.aitask_import_invoices(text,uuid,jsonb),private.aitask_import_invoices(text,uuid,jsonb) from public,anon;
grant execute on function public.aitask_import_invoices(text,uuid,jsonb),private.aitask_import_invoices(text,uuid,jsonb) to authenticated;

alter table public.aitask_plan_renewals add column pic_id text, add column next_date date,
  add constraint renewal_followup_open check(stage not in ('declined','renewed') or next_date is null);
grant insert(pic_id,next_date) on public.aitask_plan_renewals to authenticated;
create policy renewal_owner on public.aitask_plan_renewals as restrictive for insert to authenticated with check (
  pic_id is null or exists(select 1 from public.aitask_members m where m.workspace_id=aitask_plan_renewals.workspace_id
    and m.id=aitask_plan_renewals.pic_id and (m.role='Project Manager' or m.is_super_admin) and m.auth_user_id is not null)
);

-- Internal decisions are append-only. Never mutate historical prices or delete deliveries.
create table public.aitask_month_actions(
  id uuid primary key, workspace_id text not null, actor_id text not null, client_id text not null,
  cycle_id text not null, entity_type text not null default 'service_cycle' check(entity_type='service_cycle'),
  details jsonb not null, created_at timestamptz not null default now(),
  foreign key(workspace_id,entity_type,cycle_id) references public.aitask_entities(workspace_id,entity_type,entity_id) on delete cascade
);
create index month_action_cycle on public.aitask_month_actions(workspace_id,entity_type,cycle_id,created_at desc);
alter table public.aitask_month_actions enable row level security;
revoke all on public.aitask_month_actions from public,anon,authenticated;
grant select on public.aitask_month_actions to authenticated;
create policy month_actions_read on public.aitask_month_actions for select to authenticated using (
  (private.aitask_is_super_admin(workspace_id) or private.aitask_member_role(workspace_id)='Project Manager')
  and private.aitask_has_permission(workspace_id,'manageServiceCycles')
  and private.aitask_can_access_service_client(workspace_id,client_id)
);

create function private.aitask_decide_month(w text, request_id uuid, input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor text:=private.aitask_member_id(w);
  c public.aitask_entities%rowtype; d public.aitask_entities%rowtype;
  action_name text:=input->>'action'; next_status text; ops jsonb:='[]'; result jsonb;
begin
  if actor is null or not coalesce((private.aitask_is_super_admin(w) or private.aitask_member_role(w)='Project Manager')
    and private.aitask_has_permission(w,'manageServiceCycles')
    and private.aitask_can_access_service_client(w,input->>'client_id'),false) then return jsonb_build_object('code','FORBIDDEN'); end if;
  if action_name is null or action_name not in ('close','reopen','complimentary','charge','duplicate','restore')
    or coalesce(length(btrim(input->>'reason')),0) not between 1 and 500 or pg_column_size(input)>8192
    then return jsonb_build_object('code','VALIDATION'); end if;
  perform 1 from public.aitask_workspaces where id=w for update;
  if exists(select 1 from public.aitask_month_actions where workspace_id=w and id=request_id and actor_id=actor and details=input)
    then return jsonb_build_object('ok',true,'id',request_id); end if;
  if exists(select 1 from public.aitask_command_receipts where workspace_id=w and command_id=request_id)
    then return jsonb_build_object('code','CONFLICT'); end if;
  select * into c from public.aitask_entities where workspace_id=w and entity_type='service_cycle'
    and entity_id=input->>'cycle_id' and data->>'clientId'=input->>'client_id' for update;
  if not found or c.version is distinct from (input->>'version')::bigint or c.data->>'status' not in ('Published','Completed')
    or c.data->>'status' is distinct from input->>'before' then return jsonb_build_object('code','CONFLICT'); end if;
  if action_name<>'close' then
    select * into d from public.aitask_entities where workspace_id=w and entity_type='deliverable'
      and entity_id=input->>'item' and data->>'cycleId'=c.entity_id and data->>'clientId'=input->>'client_id' for update;
    if not found or d.version is distinct from (input->>'itemVersion')::bigint
      or (select id::text from public.aitask_month_actions where workspace_id=w and cycle_id=c.entity_id and details->>'item'=d.entity_id
          order by created_at desc,id desc limit 1) is distinct from input->>'previous'
      then return jsonb_build_object('code','CONFLICT'); end if;
  end if;
  if action_name in ('close','reopen') then
    if action_name='reopen' then
      if c.data->>'status'<>'Completed' or d.data->>'status'<>'Delivered' then return jsonb_build_object('code','CONFLICT'); end if;
      next_status:='Published';
      ops:=jsonb_build_array(jsonb_build_object('kind','entity','action','update','entityType','deliverable',
        'entityId',d.entity_id,'parentId',d.parent_id,'expectedVersion',d.version,
        'data',(d.data-'deliveredAt')||jsonb_build_object('status','Ready','updatedAt',now())));
    else
      if c.data->>'status'<>'Published' then return jsonb_build_object('code','CONFLICT'); end if;
      next_status:='Completed';
    end if;
    ops:=ops||jsonb_build_array(jsonb_build_object('kind','entity','action','update','entityType','service_cycle',
      'entityId',c.entity_id,'parentId',c.parent_id,'expectedVersion',c.version,
      'data',c.data||jsonb_build_object('status',next_status,'updatedAt',now())));
    result:=public.aitask_execute_service_command(w,request_id,
      case when action_name='close' then 'service_cycle.manage' else 'deliverable.manage' end,ops,null);
    if result->>'ok' is distinct from 'true' then raise check_violation; end if;
  end if;
  insert into public.aitask_month_actions(id,workspace_id,actor_id,client_id,cycle_id,details)
    values(request_id,w,actor,input->>'client_id',c.entity_id,input);
  return jsonb_build_object('ok',true,'id',request_id);
exception when integrity_constraint_violation or data_exception then
  return jsonb_build_object('code',coalesce(result->>'code','CONFLICT'));
end $$;
create function public.aitask_decide_month(w text,request_id uuid,input jsonb)
returns jsonb language sql security invoker set search_path='' as $$select private.aitask_decide_month(w,request_id,input)$$;
revoke all on function public.aitask_decide_month(text,uuid,jsonb),private.aitask_decide_month(text,uuid,jsonb) from public,anon;
grant execute on function public.aitask_decide_month(text,uuid,jsonb),private.aitask_decide_month(text,uuid,jsonb) to authenticated;
