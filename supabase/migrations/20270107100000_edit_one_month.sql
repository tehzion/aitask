-- Each month keeps its own services and price (client feedback, 28 Dec 2026).
--
-- The only way to change a month's services or price was to edit the running
-- plan, which also rewrote the running month, and next month's plan when that
-- had not been changed yet. A correction meant for one month replaced the
-- others with the latest text and price.
--
-- * aitask_edit_month_services changes one month and nothing else: not the
--   plan, not another month. It also works on a closed month.
-- * aitask_edit_running_plan no longer writes to next month's plan, and leaves
--   a month alone once that month has its own services or price.
--
-- No stored data is changed by this migration.

-- 1. A month's terms without its one-off add-ons, to compare with its plan.
create or replace function private.aitask_without_addons(p_terms jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_set(p_terms, '{serviceItems}', coalesce((
    select jsonb_agg(item order by position)
    from jsonb_array_elements(p_terms -> 'serviceItems') with ordinality as items(item, position)
    where not coalesce((item ->> 'oneOff')::boolean, false)
  ), '[]'::jsonb));
$$;
revoke all on function private.aitask_without_addons(jsonb) from public, anon, authenticated;

-- 2. A closed month can be corrected, through the new command only.
CREATE OR REPLACE FUNCTION private.aitask_set_month_services(p_workspace_id text, p_cycle_id text, p_items jsonb, p_discount_type text, p_discount_value bigint, p_tax_rate_bps integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_cycle public.aitask_entities%rowtype;
  v_item jsonb;
  v_old_item jsonb;
  v_delivery public.aitask_entities%rowtype;
  v_count integer;
  v_quantity integer;
  v_slot integer;
  v_id text;
  v_now text := to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_pricing jsonb := private.aitask_price_service_items(p_items, p_discount_type, p_discount_value, p_tax_rate_bps);
begin
  select * into v_cycle from public.aitask_entities
  where workspace_id = p_workspace_id and entity_type = 'service_cycle' and entity_id = p_cycle_id
  for update;
  if v_cycle.entity_id is null then
    raise check_violation using message = 'Month not found.';
  end if;
  -- A closed month changes only through aitask_edit_month_services.
  if coalesce(v_cycle.data ->> 'status', 'Draft') not in ('Draft', 'Published')
    and not (v_cycle.data ->> 'status' = 'Completed'
      and coalesce(current_setting('aitask.edit_closed_month', true), '') = p_cycle_id) then
    raise check_violation using message = 'Only an open month can change its services. Reopen it first.';
  end if;

  -- Services removed, or with a lower quantity: their extra deliveries must not have started.
  for v_delivery in
    select delivery.* from public.aitask_entities delivery
    where delivery.workspace_id = p_workspace_id
      and delivery.entity_type = 'deliverable'
      and delivery.cycle_id = p_cycle_id
      -- Only services that are removed or get a new quantity change their deliveries.
      and exists (
        select 1 from jsonb_array_elements(coalesce(v_cycle.data -> 'serviceItems', '[]'::jsonb)) old_item
        where old_item ->> 'id' = delivery.data ->> 'serviceItemId'
          and (old_item ->> 'quantity')::integer is distinct from (
            select (item ->> 'quantity')::integer from jsonb_array_elements(p_items) item
            where item ->> 'id' = old_item ->> 'id')
      )
      and coalesce((delivery.data ->> 'sequence')::integer, 1) > coalesce((
        select (item ->> 'quantity')::integer from jsonb_array_elements(p_items) item
        where item ->> 'id' = delivery.data ->> 'serviceItemId'), 0)
    order by delivery.data ->> 'serviceItemId', (delivery.data ->> 'sequence')::integer
  loop
    if private.aitask_delivery_started(p_workspace_id, v_delivery) then
      raise check_violation using message = format(
        'Delivery "%s" already has work, so its service and quantity must stay. Lower the quantity only for deliveries not started.',
        v_delivery.data ->> 'title');
    end if;
    delete from public.aitask_entities
    where workspace_id = p_workspace_id and entity_type = 'deliverable' and entity_id = v_delivery.entity_id;
  end loop;

  for v_item in select value from jsonb_array_elements(p_items) loop
    select item into v_old_item from jsonb_array_elements(coalesce(v_cycle.data -> 'serviceItems', '[]'::jsonb)) item
    where item ->> 'id' = v_item ->> 'id';

    -- Generated workflow tasks are tied to their service's workflow.
    if v_old_item is not null
      and v_old_item -> 'workflow' is distinct from v_item -> 'workflow'
      and exists (
        select 1 from public.aitask_entities task
        join public.aitask_entities delivery on delivery.workspace_id = task.workspace_id
          and delivery.entity_type = 'deliverable' and delivery.entity_id = task.data ->> 'deliverableId'
        where task.workspace_id = p_workspace_id and task.entity_type = 'task'
          and coalesce((task.data ->> 'generatedFromDeliverable')::boolean, false)
          and delivery.cycle_id = p_cycle_id and delivery.data ->> 'serviceItemId' = v_item ->> 'id'
      ) then
      raise check_violation using message = format(
        '"%s" already has workflow tasks this month, so its task workflow must stay.', v_item ->> 'name');
    end if;

    -- Untouched titles follow a renamed service.
    if v_old_item is not null and v_old_item ->> 'name' is distinct from v_item ->> 'name' then
      update public.aitask_entities delivery
      set data = delivery.data || jsonb_build_object('title', (v_item ->> 'name') || ' ' || (delivery.data ->> 'sequence'), 'updatedAt', v_now)
      where delivery.workspace_id = p_workspace_id and delivery.entity_type = 'deliverable'
        and delivery.cycle_id = p_cycle_id and delivery.data ->> 'serviceItemId' = v_item ->> 'id'
        and delivery.data ->> 'title' = (v_old_item ->> 'name') || ' ' || (delivery.data ->> 'sequence');
    end if;

    v_quantity := (v_item ->> 'quantity')::integer;
    continue when v_old_item is not null and (v_old_item ->> 'quantity')::integer = v_quantity;
    select greatest(
      coalesce(max((delivery.data ->> 'sequence')::integer), 0),
      case when v_old_item is null then 0 else least((v_old_item ->> 'quantity')::integer, v_quantity) end
    ) into v_count
    from public.aitask_entities delivery
    where delivery.workspace_id = p_workspace_id and delivery.entity_type = 'deliverable'
      and delivery.cycle_id = p_cycle_id and delivery.data ->> 'serviceItemId' = v_item ->> 'id';
    for v_slot in (v_count + 1)..v_quantity loop
      v_id := 'DL-' || replace(gen_random_uuid()::text, '-', '');
      insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
      values (p_workspace_id, 'deliverable', v_id, p_cycle_id, jsonb_build_object(
        'id', v_id,
        'clientId', v_cycle.data ->> 'clientId',
        'clientName', v_cycle.data ->> 'clientName',
        'planId', v_cycle.data ->> 'planId',
        'cycleId', p_cycle_id,
        'serviceItemId', v_item ->> 'id',
        'sequence', v_slot,
        'title', (v_item ->> 'name') || ' ' || v_slot,
        'status', 'Planned',
        'taskIds', '[]'::jsonb,
        'attachments', '[]'::jsonb,
        'createdAt', v_now,
        'updatedAt', v_now
      ));
    end loop;
  end loop;

  perform set_config('aitask.edit_month_pricing', p_cycle_id, true);
  update public.aitask_entities
  set data = data || jsonb_build_object(
    'serviceItems', private.aitask_unpriced_service_items(p_items),
    'discountType', v_pricing ->> 'discountType',
    'discountValue', 0,
    'taxRateBps', 0,
    'updatedAt', v_now)
  where workspace_id = p_workspace_id and entity_type = 'service_cycle' and entity_id = p_cycle_id;
  perform private.aitask_write_pricing_snapshot(
    p_workspace_id, v_cycle.data ->> 'clientId', 'service_cycle', p_cycle_id,
    v_cycle.data ->> 'pricingSnapshotId', v_pricing);
  perform set_config('aitask.edit_month_pricing', '', true);
end;
$function$;

-- 3. One month's services, prices, discount and tax.
create or replace function public.aitask_edit_month_services(
  p_workspace_id text, p_cycle_id text, p_service_items jsonb,
  p_discount_type text, p_discount_value bigint, p_tax_rate_bps integer,
  p_expected_version bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cycle public.aitask_entities%rowtype;
  v_items jsonb;
  v_command text := current_setting('aitask.command_type', true);
begin
  select * into v_cycle from public.aitask_entities
  where workspace_id = p_workspace_id and entity_type = 'service_cycle' and entity_id = p_cycle_id;
  if v_cycle.entity_id is null or v_cycle.data ? 'planDeletedAt' then
    raise check_violation using message = 'Month not found.';
  end if;
  perform private.aitask_require_plan_editor(p_workspace_id, v_cycle.client_id);
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':service-client:' || v_cycle.client_id, 0));
  select * into v_cycle from public.aitask_entities
  where workspace_id = p_workspace_id and entity_type = 'service_cycle' and entity_id = p_cycle_id
  for update;
  if v_cycle.data ->> 'status' = 'Cancelled' then
    raise check_violation using message = 'This month has been removed.';
  end if;
  if private.aitask_month_has_payment(p_workspace_id, p_cycle_id) then
    raise check_violation using message = 'This month has a payment recorded. Void the payment before changing its services or price.';
  end if;

  v_items := private.aitask_clean_service_items(p_service_items);
  -- Two people can have the same month open: the second save must not replace the first.
  if p_expected_version is not null and v_cycle.version is distinct from p_expected_version then
    -- The same edit sent again after a lost reply is already saved.
    if private.aitask_service_price_terms(v_cycle) = jsonb_build_object(
      'serviceItems', v_items, 'discountType', p_discount_type,
      'discountValue', case when p_discount_type = 'none' then 0 else coalesce(p_discount_value, 0) end,
      'taxRateBps', p_tax_rate_bps) then
      return jsonb_build_object('ok', true);
    end if;
    raise check_violation using message = 'This month was changed by someone else while you had it open. Close this window and open it again to see the latest.';
  end if;

  perform set_config('aitask.command_type', 'service_cycle.edit_services', true);
  perform set_config('aitask.month_edit', 'allowed', true);
  perform set_config('aitask.edit_closed_month', p_cycle_id, true);
  perform private.aitask_set_month_services(p_workspace_id, p_cycle_id,
    v_items, p_discount_type, coalesce(p_discount_value, 0), p_tax_rate_bps);
  perform set_config('aitask.edit_closed_month', '', true);
  perform set_config('aitask.month_edit', '', true);
  perform set_config('aitask.command_type', coalesce(v_command, ''), true);
  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.aitask_edit_month_services(text, text, jsonb, text, bigint, integer, bigint) from public, anon;
grant execute on function public.aitask_edit_month_services(text, text, jsonb, text, bigint, integer, bigint) to authenticated;

-- 4. A plan edit stays out of next month's plan and out of a month with its own terms.
CREATE OR REPLACE FUNCTION public.aitask_edit_running_plan(p_workspace_id text, p_plan_id text, p_name text, p_service_items jsonb, p_discount_type text, p_discount_value bigint, p_tax_rate_bps integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_plan public.aitask_entities%rowtype;
  v_items jsonb;
  v_pricing jsonb;
  v_month public.aitask_entities%rowtype;
  v_month_items jsonb;
  v_month_terms jsonb;
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_now text := to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_command text := current_setting('aitask.command_type', true);
  v_month_result text := 'none';
  v_next_result text := 'none';
  v_plan_terms jsonb;
begin
  select * into v_plan from public.aitask_entities
  where workspace_id = p_workspace_id and entity_type = 'client_plan' and entity_id = p_plan_id
  for update;
  if v_plan.entity_id is null or v_plan.data ? 'planDeletedAt' then
    raise check_violation using message = 'Plan not found.';
  end if;
  perform private.aitask_require_plan_editor(p_workspace_id, v_plan.client_id);
  if v_plan.data ->> 'status' <> 'Active' then
    raise check_violation using message = 'Only a running plan can be edited here. Edit a draft plan from its details.';
  end if;
  if btrim(coalesce(p_name, '')) = '' or length(p_name) > 160 then
    raise check_violation using message = 'Give the plan a name.';
  end if;

  -- Plan services never carry a one-off add-on.
  v_items := private.aitask_clean_service_items(p_service_items);
  select coalesce(jsonb_agg(item - 'oneOff'), '[]'::jsonb) into v_items from jsonb_array_elements(v_items) item;
  v_pricing := private.aitask_price_service_items(v_items, p_discount_type, coalesce(p_discount_value, 0), p_tax_rate_bps);

  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':service-client:' || v_plan.client_id, 0));
  perform set_config('aitask.command_type', 'client_plan.edit_running', true);
  perform set_config('aitask.month_edit', 'allowed', true);

  -- Next month's plan is its own plan: this edit never changes it.
  v_plan_terms := private.aitask_service_price_terms(v_plan);
  if exists (
    select 1 from public.aitask_entities
    where workspace_id = p_workspace_id and entity_type = 'client_plan'
      and data ->> 'status' = 'Draft' and data ->> 'supersedesPlanId' = p_plan_id
      and not (data ? 'planDeletedAt')
  ) then
    v_next_result := 'kept';
  end if;

  update public.aitask_entities
  set data = data || jsonb_build_object('name', btrim(p_name),
    'serviceItems', private.aitask_unpriced_service_items(v_items),
    'discountType', v_pricing ->> 'discountType', 'discountValue', 0, 'taxRateBps', 0, 'updatedAt', v_now)
  where workspace_id = p_workspace_id and entity_type = 'client_plan' and entity_id = p_plan_id;
  perform private.aitask_write_pricing_snapshot(p_workspace_id, v_plan.client_id, 'client_plan', p_plan_id, null, v_pricing);

  -- This month: the open month running today, else the next open one.
  select * into v_month from public.aitask_entities
  where workspace_id = p_workspace_id and entity_type = 'service_cycle'
    and data ->> 'planId' = p_plan_id
    and coalesce(data ->> 'status', 'Draft') in ('Draft', 'Published')
    and (data ->> 'periodEnd')::date >= v_today
  order by ((data ->> 'periodStart')::date > v_today), (data ->> 'periodStart')::date
  limit 1;
  if v_month.entity_id is not null then
    v_month_terms := private.aitask_service_price_terms(v_month);
    if private.aitask_month_has_payment(p_workspace_id, v_month.entity_id) then
      v_month_result := 'paid';
    elsif private.aitask_without_addons(v_month_terms) <> v_plan_terms then
      -- The month was given its own services or price: it keeps them.
      v_month_result := 'kept';
    else
      -- The month keeps its one-off add-ons, at their own price.
      select v_items || coalesce(jsonb_agg(item), '[]'::jsonb) into v_month_items
      from jsonb_array_elements(v_month_terms -> 'serviceItems') item
      where coalesce((item ->> 'oneOff')::boolean, false);
      perform private.aitask_set_month_services(p_workspace_id, v_month.entity_id,
        private.aitask_clean_service_items(v_month_items), p_discount_type, coalesce(p_discount_value, 0), p_tax_rate_bps);
      v_month_result := 'updated';
    end if;
  end if;

  perform set_config('aitask.month_edit', '', true);
  perform set_config('aitask.command_type', coalesce(v_command, ''), true);
  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  return jsonb_build_object('ok', true, 'month', v_month_result, 'monthId', v_month.entity_id, 'nextPlan', v_next_result);
end;
$function$;
