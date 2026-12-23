-- Plan edits and add-ons keep prices where the app reads them (23 Dec 2026).
--
-- A plan or month record never carries its prices: the app stores 0 on the
-- record and the real price, discount and tax in its service_pricing_snapshot.
-- The commands from 20261214100000 broke that rule both ways:
--
-- * They wrote real prices on the record. The app then sent its own copy (0)
--   with the next save, the frozen-month guard saw a price change, and the
--   whole save was refused with "A published service cycle keeps its frozen
--   price terms.", for example when the month's last delivery was completed.
-- * They read prices from the record. Adding or removing an add-on therefore
--   set the month's other services, discount and tax to 0 in its pricing
--   snapshot, and so its total. A plan edit did the same to add-on prices.
--
-- The commands now read from and write to the pricing snapshot only, and the
-- records they changed are corrected below.

-- 1. Helpers.
create or replace function private.aitask_unpriced_service_items(p_items jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(item || '{"unitPriceMinor": 0}'::jsonb order by position), '[]'::jsonb)
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as items(item, position);
$$;

revoke all on function private.aitask_unpriced_service_items(jsonb) from public, anon, authenticated;

-- A plan's or month's services with their real prices, and its discount and
-- tax, as applyPricingSnapshot in src/lib/serviceManagement.ts reads them.
create or replace function private.aitask_service_price_terms(p_record public.aitask_entities)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_price jsonb;
begin
  select snapshot.data into v_price
  from public.aitask_entities snapshot
  where snapshot.workspace_id = p_record.workspace_id
    and snapshot.entity_type = 'service_pricing_snapshot'
    and snapshot.data ->> 'parentType' = p_record.entity_type
    and snapshot.data ->> 'parentId' = p_record.entity_id
  order by (snapshot.entity_id is not distinct from p_record.data ->> 'pricingSnapshotId') desc, snapshot.entity_id
  limit 1;
  return jsonb_build_object(
    'serviceItems', (
      select coalesce(jsonb_agg(item || jsonb_build_object('unitPriceMinor', coalesce(
        (select (line ->> 'unitPriceMinor')::bigint
          from jsonb_array_elements(coalesce(v_price -> 'itemPrices', '[]'::jsonb)) line
          where line ->> 'serviceItemId' = item ->> 'id' limit 1),
        (item ->> 'unitPriceMinor')::bigint, 0)) order by position), '[]'::jsonb)
      from jsonb_array_elements(coalesce(p_record.data -> 'serviceItems', '[]'::jsonb)) with ordinality as items(item, position)
    ),
    'discountType', coalesce(v_price ->> 'discountType', p_record.data ->> 'discountType', 'none'),
    'discountValue', coalesce((v_price ->> 'discountValue')::bigint, (p_record.data ->> 'discountValue')::bigint, 0),
    'taxRateBps', coalesce((v_price ->> 'taxRateBps')::integer, (p_record.data ->> 'taxRateBps')::integer, 0)
  );
end;
$$;

revoke all on function private.aitask_service_price_terms(public.aitask_entities) from public, anon, authenticated;

-- 2. The commands, redefined from 20261214100000.
create or replace function private.aitask_set_month_services(
  p_workspace_id text, p_cycle_id text, p_items jsonb,
  p_discount_type text, p_discount_value bigint, p_tax_rate_bps integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
  if coalesce(v_cycle.data ->> 'status', 'Draft') not in ('Draft', 'Published') then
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
$$;

create or replace function public.aitask_edit_running_plan(
  p_workspace_id text,
  p_plan_id text,
  p_name text,
  p_service_items jsonb,
  p_discount_type text,
  p_discount_value bigint,
  p_tax_rate_bps integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.aitask_entities%rowtype;
  v_next public.aitask_entities%rowtype;
  v_items jsonb;
  v_pricing jsonb;
  v_month public.aitask_entities%rowtype;
  v_month_items jsonb;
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

  -- A next-month plan copied from this one, and not changed since, follows the edit.
  select * into v_next from public.aitask_entities
  where workspace_id = p_workspace_id and entity_type = 'client_plan'
    and data ->> 'status' = 'Draft' and data ->> 'supersedesPlanId' = p_plan_id
    and not (data ? 'planDeletedAt')
  for update;
  if v_next.entity_id is not null then
    -- Compared with their real prices: a next-month plan with only a new
    -- price has been changed too, and keeps it.
    v_plan_terms := private.aitask_service_price_terms(v_plan);
    if private.aitask_service_price_terms(v_next) = v_plan_terms then
      update public.aitask_entities
      set data = data || jsonb_build_object('serviceItems', private.aitask_unpriced_service_items(v_items),
        'discountType', v_pricing ->> 'discountType', 'discountValue', 0, 'taxRateBps', 0, 'updatedAt', v_now)
      where workspace_id = p_workspace_id and entity_type = 'client_plan' and entity_id = v_next.entity_id;
      perform private.aitask_write_pricing_snapshot(p_workspace_id, v_plan.client_id, 'client_plan', v_next.entity_id, null, v_pricing);
      v_next_result := 'updated';
    else
      v_next_result := 'kept';
    end if;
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
    if private.aitask_month_has_payment(p_workspace_id, v_month.entity_id) then
      v_month_result := 'paid';
    else
      -- The month keeps its one-off add-ons, at their own price.
      select v_items || coalesce(jsonb_agg(item), '[]'::jsonb) into v_month_items
      from jsonb_array_elements(private.aitask_service_price_terms(v_month) -> 'serviceItems') item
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
$$;

create or replace function public.aitask_add_month_addon(p_workspace_id text, p_cycle_id text, p_item jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cycle public.aitask_entities%rowtype;
  v_item jsonb;
  v_items jsonb;
  v_terms jsonb;
  v_command text := current_setting('aitask.command_type', true);
begin
  select * into v_cycle from public.aitask_entities
  where workspace_id = p_workspace_id and entity_type = 'service_cycle' and entity_id = p_cycle_id
  for update;
  if v_cycle.entity_id is null or v_cycle.data ? 'planDeletedAt' then
    raise check_violation using message = 'Month not found.';
  end if;
  perform private.aitask_require_plan_editor(p_workspace_id, v_cycle.client_id);
  if jsonb_typeof(p_item) is distinct from 'object' then
    raise check_violation using message = 'Every service item needs a name and unit.';
  end if;
  v_item := p_item || jsonb_build_object('oneOff', true,
    'id', coalesce(nullif(btrim(coalesce(p_item ->> 'id', '')), ''), 'ADDON-' || replace(gen_random_uuid()::text, '-', '')));
  v_terms := private.aitask_service_price_terms(v_cycle);
  v_items := private.aitask_clean_service_items((v_terms -> 'serviceItems') || jsonb_build_array(v_item));

  perform set_config('aitask.command_type', 'service_cycle.addon', true);
  perform set_config('aitask.month_edit', 'allowed', true);
  perform private.aitask_set_month_services(p_workspace_id, p_cycle_id, v_items,
    v_terms ->> 'discountType', (v_terms ->> 'discountValue')::bigint, (v_terms ->> 'taxRateBps')::integer);
  perform set_config('aitask.month_edit', '', true);
  perform set_config('aitask.command_type', coalesce(v_command, ''), true);
  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  return jsonb_build_object('ok', true, 'itemId', v_item ->> 'id');
end;
$$;

create or replace function public.aitask_remove_month_addon(p_workspace_id text, p_cycle_id text, p_item_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cycle public.aitask_entities%rowtype;
  v_items jsonb;
  v_terms jsonb;
  v_command text := current_setting('aitask.command_type', true);
begin
  select * into v_cycle from public.aitask_entities
  where workspace_id = p_workspace_id and entity_type = 'service_cycle' and entity_id = p_cycle_id
  for update;
  if v_cycle.entity_id is null or v_cycle.data ? 'planDeletedAt' then
    raise check_violation using message = 'Month not found.';
  end if;
  perform private.aitask_require_plan_editor(p_workspace_id, v_cycle.client_id);
  if not exists (
    select 1 from jsonb_array_elements(coalesce(v_cycle.data -> 'serviceItems', '[]'::jsonb)) item
    where item ->> 'id' = p_item_id and coalesce((item ->> 'oneOff')::boolean, false)
  ) then
    raise check_violation using message = 'Only an add-on can be removed from a month.';
  end if;
  v_terms := private.aitask_service_price_terms(v_cycle);
  select coalesce(jsonb_agg(item), '[]'::jsonb) into v_items
  from jsonb_array_elements(v_terms -> 'serviceItems') item
  where item ->> 'id' <> p_item_id;
  if jsonb_array_length(v_items) = 0 then
    raise check_violation using message = 'A month needs at least one service.';
  end if;

  perform set_config('aitask.command_type', 'service_cycle.addon', true);
  perform set_config('aitask.month_edit', 'allowed', true);
  perform private.aitask_set_month_services(p_workspace_id, p_cycle_id, v_items,
    v_terms ->> 'discountType', (v_terms ->> 'discountValue')::bigint, (v_terms ->> 'taxRateBps')::integer);
  perform set_config('aitask.month_edit', '', true);
  perform set_config('aitask.command_type', coalesce(v_command, ''), true);
  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  return jsonb_build_object('ok', true);
end;
$$;

-- 3. Correct the records already changed.
create or replace function private.aitask_repair_month_price_terms()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_record public.aitask_entities%rowtype;
  v_terms jsonb;
  v_items jsonb;
  v_command text := current_setting('aitask.command_type', true);
  v_restored integer := 0;
  v_unpriced integer := 0;
  v_workspaces text[] := array[]::text[];
begin
  perform set_config('aitask.command_type', 'service_pricing.repair', true);

  -- a. A month whose service prices an add-on set to 0 gets back the prices,
  -- discount and tax it had just before (from the change history). Its add-ons
  -- keep their price. Left alone: a month with a payment, and one whose price
  -- was set again by a later plan edit.
  for v_row in
    select distinct on (history.workspace_id, history.entity_id)
      history.workspace_id, history.entity_id, history.before_data, cycle.entity_id as cycle_id
    from public.aitask_entity_history history
    join public.aitask_entities snapshot on snapshot.workspace_id = history.workspace_id
      and snapshot.entity_type = 'service_pricing_snapshot' and snapshot.entity_id = history.entity_id
    join public.aitask_entities cycle on cycle.workspace_id = snapshot.workspace_id
      and cycle.entity_type = 'service_cycle' and cycle.entity_id = snapshot.data ->> 'parentId'
    where history.entity_type = 'service_pricing_snapshot'
      and history.action = 'update'
      and history.command_type = 'service_cycle.addon'
      and snapshot.data ->> 'parentType' = 'service_cycle'
      and not (snapshot.data ? 'planDeletedAt')
      and not private.aitask_month_has_payment(cycle.workspace_id, cycle.entity_id)
      and exists (
        select 1
        from jsonb_array_elements(history.before_data -> 'itemPrices') was
        join jsonb_array_elements(history.after_data -> 'itemPrices') became
          on became ->> 'serviceItemId' = was ->> 'serviceItemId'
        join jsonb_array_elements(snapshot.data -> 'itemPrices') now_price
          on now_price ->> 'serviceItemId' = was ->> 'serviceItemId'
        where (was ->> 'unitPriceMinor')::bigint > 0
          and (became ->> 'unitPriceMinor')::bigint = 0
          and (now_price ->> 'unitPriceMinor')::bigint = 0
      )
      and not exists (
        select 1 from public.aitask_entity_history later
        where later.workspace_id = history.workspace_id
          and later.entity_type = 'service_pricing_snapshot'
          and later.entity_id = history.entity_id
          and later.command_type = 'client_plan.edit_running'
          and later.occurred_at > history.occurred_at
      )
    order by history.workspace_id, history.entity_id, history.occurred_at
  loop
    select * into v_record from public.aitask_entities
    where workspace_id = v_row.workspace_id and entity_type = 'service_cycle' and entity_id = v_row.cycle_id
    for update;
    v_terms := private.aitask_service_price_terms(v_record);
    select jsonb_agg(item || jsonb_build_object('unitPriceMinor', greatest((item ->> 'unitPriceMinor')::bigint, coalesce((
      select (line ->> 'unitPriceMinor')::bigint
      from jsonb_array_elements(v_row.before_data -> 'itemPrices') line
      where line ->> 'serviceItemId' = item ->> 'id' limit 1), 0))) order by position)
    into v_items
    from jsonb_array_elements(v_terms -> 'serviceItems') with ordinality as items(item, position);
    perform set_config('aitask.edit_month_pricing', v_row.cycle_id, true);
    perform private.aitask_write_pricing_snapshot(
      v_row.workspace_id, v_record.data ->> 'clientId', 'service_cycle', v_row.cycle_id, v_row.entity_id,
      private.aitask_price_service_items(v_items, coalesce(v_row.before_data ->> 'discountType', 'none'),
        coalesce((v_row.before_data ->> 'discountValue')::bigint, 0), coalesce((v_row.before_data ->> 'taxRateBps')::integer, 0)));
    perform set_config('aitask.edit_month_pricing', '', true);
    v_restored := v_restored + 1;
    v_workspaces := v_workspaces || v_row.workspace_id;
  end loop;

  -- b. Plans and months that carry prices, when their pricing snapshot has
  -- every service: the record goes back to 0. No total changes.
  for v_record in
    select record.* from public.aitask_entities record
    where record.entity_type in ('client_plan', 'service_cycle')
      and jsonb_typeof(record.data -> 'serviceItems') = 'array'
      and (coalesce(record.data ->> 'discountValue', '0') <> '0'
        or coalesce(record.data ->> 'taxRateBps', '0') <> '0'
        or exists (select 1 from jsonb_array_elements(record.data -> 'serviceItems') item
          where coalesce(item ->> 'unitPriceMinor', '0') <> '0'))
      and exists (
        select 1 from public.aitask_entities snapshot
        where snapshot.workspace_id = record.workspace_id
          and snapshot.entity_type = 'service_pricing_snapshot'
          and snapshot.data ->> 'parentType' = record.entity_type
          and snapshot.data ->> 'parentId' = record.entity_id
          and not exists (
            select 1 from jsonb_array_elements(record.data -> 'serviceItems') item
            where not exists (select 1 from jsonb_array_elements(snapshot.data -> 'itemPrices') line
              where line ->> 'serviceItemId' = item ->> 'id'))
      )
    for update
  loop
    perform set_config('aitask.edit_month_pricing', v_record.entity_id, true);
    update public.aitask_entities
    set data = data || jsonb_build_object(
      'serviceItems', private.aitask_unpriced_service_items(data -> 'serviceItems'), 'discountValue', 0, 'taxRateBps', 0)
    where workspace_id = v_record.workspace_id and entity_type = v_record.entity_type and entity_id = v_record.entity_id;
    v_unpriced := v_unpriced + 1;
    v_workspaces := v_workspaces || v_record.workspace_id;
  end loop;

  perform set_config('aitask.edit_month_pricing', '', true);
  perform set_config('aitask.command_type', coalesce(v_command, ''), true);
  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = any(v_workspaces);
  return jsonb_build_object('restored', v_restored, 'unpriced', v_unpriced);
end;
$$;

revoke all on function private.aitask_repair_month_price_terms() from public, anon, authenticated, service_role;

select private.aitask_repair_month_price_terms();
