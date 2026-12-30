-- Pending or disputed proposals must not replace the last approved adjustment.
CREATE OR REPLACE FUNCTION private.aitask_cycle_payment_status(p_workspace_id text, p_cycle_id text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with price as (
    select coalesce(max((snapshot.data ->> 'totalMinor')::bigint), 0) as total
    from public.aitask_entities snapshot
    where snapshot.workspace_id = p_workspace_id
      and snapshot.entity_type = 'service_pricing_snapshot'
      and snapshot.data ->> 'parentType' = 'service_cycle'
      and snapshot.data ->> 'parentId' = p_cycle_id
      and (snapshot.data ->> 'totalMinor') ~ '^\d+$'
  ), received as (
    select coalesce(sum((payment.data ->> 'amountMinor')::bigint), 0) as amount
    from public.aitask_entities payment
    where payment.workspace_id = p_workspace_id
      and payment.entity_type = 'service_cycle_payment'
      and payment.data ->> 'cycleId' = p_cycle_id
      and coalesce(payment.data ->> 'voidedAt', '') = ''
      and (payment.data ->> 'amountMinor') ~ '^\d+$'
  )
  select case
    when price.total > 0 and received.amount >= price.total then 'paid'
    when price.total > 0 and received.amount + coalesce((select case when gross_minor=price.total then credit_minor else 0 end
      from public.aitask_invoice_reviews where workspace_id=p_workspace_id and cycle_id=p_cycle_id and decision in ('verified','waived') order by revision desc limit 1),0)>=price.total then 'settled'
    when received.amount <= 0 then 'unpaid'
    else 'partial'
  end
  from price, received;
$function$;

CREATE OR REPLACE FUNCTION public.aitask_execute_payment_command(p_workspace_id text, p_command_id uuid, p_command_type text, p_operations jsonb, p_expected_workspace_version bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor text := private.aitask_member_id(p_workspace_id);
  op jsonb; receipt jsonb; previous jsonb; cycle jsonb; pricing jsonb;
  payment_id text; v_cycle_id text; v_client_id text; amount bigint; charge bigint;
  received bigint; actual bigint; workspace_version bigint; row_version bigint;
  row_updated timestamptz; response jsonb; replay jsonb;
begin
  if (select auth.uid()) is null or actor is null
    or private.aitask_member_role(p_workspace_id)='Client'
    or not (private.aitask_has_permission(p_workspace_id,'manageServiceCycles') or private.aitask_has_permission(p_workspace_id,'recordPayments'))
    or not private.aitask_has_permission(p_workspace_id,'viewServicePrices') then
    return jsonb_build_object('ok',false,'code','FORBIDDEN','error','Payment management and price access are required.');
  end if;
  if p_command_type not in ('service_cycle_payment.record','service_cycle_payment.void')
    or jsonb_typeof(p_operations) is distinct from 'array' or jsonb_array_length(p_operations)<>1 then
    return jsonb_build_object('ok',false,'code','VALIDATION','error','One payment operation is required.');
  end if;
  -- Consistent workspace -> cycle lock order. Replays are checked before stale
  -- workspace versions, so a lost response never inserts another receipt.
  select version into workspace_version from public.aitask_workspaces where id=p_workspace_id for update;
  select r.response into replay from public.aitask_command_receipts r
    where r.workspace_id=p_workspace_id and r.actor_member_id=actor and r.command_id=p_command_id;
  if replay is not null then return replay || jsonb_build_object('replayed',true); end if;
  if p_expected_workspace_version is not null and p_expected_workspace_version<>workspace_version then
    return jsonb_build_object('ok',false,'code','CONFLICT','conflict',jsonb_build_object('entityType','workspace','actualVersion',workspace_version),'error','The workspace changed. Refresh before recording payment.');
  end if;
  op:=p_operations->0; receipt:=op->'data'; payment_id:=op->>'entityId';
  if op->>'kind' is distinct from 'entity' or op->>'entityType' is distinct from 'service_cycle_payment'
    or nullif(payment_id,'') is null or receipt->>'id' is distinct from payment_id then
    raise check_violation using message='Invalid receipt operation.';
  end if;
  select data,version into previous,actual from public.aitask_entities
    where workspace_id=p_workspace_id and entity_type='service_cycle_payment' and entity_id=payment_id;
  if p_command_type='service_cycle_payment.record' and (op->>'action' is distinct from 'insert' or previous is not null) then
    raise check_violation using message='Receipt already exists.';
  elsif p_command_type='service_cycle_payment.void' and (op->>'action' is distinct from 'update' or previous is null) then
    raise check_violation using message='Receipt does not exist.';
  end if;
  v_cycle_id:=coalesce(previous->>'cycleId',receipt->>'cycleId');
  select data into cycle from public.aitask_entities where workspace_id=p_workspace_id
    and entity_type='service_cycle' and entity_id=v_cycle_id for update;
  v_client_id:=cycle->>'clientId';
  if cycle is null or not private.aitask_can_access_service_client(p_workspace_id,v_client_id)
    or receipt->>'clientId' is distinct from v_client_id or receipt->>'cycleId' is distinct from v_cycle_id
    or op->>'parentId' is distinct from v_cycle_id then
    return jsonb_build_object('ok',false,'code','FORBIDDEN','error','This cycle is outside your client access.');
  end if;
  perform set_config('aitask.command_type',p_command_type,true);
  perform set_config('aitask.command_id',p_command_id::text,true);
  perform set_config('aitask.payment_write','allowed',true);
  if p_command_type='service_cycle_payment.record' then
    if coalesce(receipt->>'amountMinor','') !~ '^[0-9]+$' then raise check_violation using message='Invalid amount.'; end if;
    amount:=(receipt->>'amountMinor')::bigint;
    if amount<=0 or amount>9007199254740991 or coalesce(receipt->>'paymentDate','') !~ '^\d{4}-\d{2}-\d{2}$'
      or (receipt->>'paymentDate')::date>(now() at time zone 'Asia/Kuala_Lumpur')::date then
      raise check_violation using message='Invalid amount or future payment date.';
    end if;
    select data into pricing from public.aitask_entities where workspace_id=p_workspace_id
      and entity_type='service_pricing_snapshot' and data->>'parentType'='service_cycle'
      and data->>'parentId'=v_cycle_id and data->>'clientId'=v_client_id limit 1;
    charge:=private.aitask_invoice_gross(cycle,pricing);
    select coalesce(sum((data->>'amountMinor')::bigint),0) into received from public.aitask_entities
      where workspace_id=p_workspace_id and entity_type='service_cycle_payment'
      and data->>'cycleId'=v_cycle_id and data->>'voidedAt' is null;
    charge:=charge-coalesce((select case when gross_minor=charge then credit_minor else 0 end from public.aitask_invoice_reviews
      where workspace_id=p_workspace_id and cycle_id=v_cycle_id and client_id=v_client_id
      and decision in ('verified','waived') order by revision desc limit 1),0);
    if cycle->>'status' not in ('Published','Completed') then raise check_violation using message='Month is not published.'; end if;
    if amount>charge-received then raise check_violation using message='The amount exceeds the remaining balance.'; end if;
    receipt:=jsonb_build_object('id',payment_id,'cycleId',v_cycle_id,'clientId',v_client_id,
      'amountMinor',amount,'paymentDate',receipt->>'paymentDate','createdBy',actor,'createdAt',now());
    if length(op->'data'->>'reference')>120 or length(op->'data'->>'method')>40 then raise check_violation using message='Receipt details too long.'; end if;
    if nullif(op->'data'->>'proofPath','') is not null and not exists(select 1 from storage.objects
      where bucket_id='billing-evidence' and name=op->'data'->>'proofPath'
        and starts_with(name,p_workspace_id||'/'||v_client_id||'/'||v_cycle_id||'/'))
      then raise check_violation using message='Receipt evidence not found.'; end if;
    receipt:=receipt||jsonb_strip_nulls(jsonb_build_object('reference',nullif(btrim(op->'data'->>'reference'),''),
      'method',nullif(op->'data'->>'method',''),'proofPath',nullif(op->'data'->>'proofPath','')));
    insert into public.aitask_entities(workspace_id,entity_type,entity_id,parent_id,data)
      values(p_workspace_id,'service_cycle_payment',payment_id,v_cycle_id,receipt) returning version,updated_at into row_version,row_updated;
  else
    if previous->>'voidedAt' is not null or nullif(btrim(receipt->>'voidReason'),'') is null
      or (op->>'expectedVersion')::bigint is distinct from actual
      or (receipt-array['voidedAt','voidedBy','voidReason']::text[]) is distinct from previous then
      raise check_violation using message='Receipt changed or missing void reason.';
    end if;
    receipt:=previous||jsonb_build_object('voidedBy',actor,'voidedAt',now(),'voidReason',left(btrim(receipt->>'voidReason'),1000));
    update public.aitask_entities set data=receipt where workspace_id=p_workspace_id
      and entity_type='service_cycle_payment' and entity_id=payment_id returning version,updated_at into row_version,row_updated;
  end if;
  perform set_config('aitask.payment_write','',true);
  insert into public.aitask_audit_events(workspace_id,actor_member_id,command_id,action,entity_type,entity_id,changed_fields,metadata)
    values(p_workspace_id,actor,p_command_id,op->>'action','service_cycle_payment',payment_id,
      private.aitask_json_changed_fields(coalesce(previous,'{}'),receipt),jsonb_build_object('cycleId',v_cycle_id));
  update public.aitask_workspaces set version=version+1,updated_at=now() where id=p_workspace_id returning version into workspace_version;
  response:=jsonb_build_object('ok',true,'commandId',p_command_id,'workspaceVersion',workspace_version,
    'changed',jsonb_build_array(jsonb_build_object('entityType','service_cycle_payment','entityId',payment_id,'version',row_version,'updatedAt',row_updated)),
    'deleted','[]'::jsonb,'refreshScope','rows');
  insert into public.aitask_command_receipts(workspace_id,actor_member_id,command_id,command_type,response)
    values(p_workspace_id,actor,p_command_id,p_command_type,response);
  return response;
exception when check_violation or invalid_text_representation or datetime_field_overflow or numeric_value_out_of_range then
  return jsonb_build_object('ok',false,'code','VALIDATION','error',sqlerrm);
end $function$;
