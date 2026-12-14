-- PMs can edit a running plan, delete a plan, and add add-ons
-- (client feedback, 14 Dec 2026).
--
-- * Edit a running plan: its services, quantities, prices, discount and tax
--   change from this month. The month running today (or the next one, if none
--   is running) takes the same change, unless a payment is recorded for it.
--   Deliveries are added for new quantity; deliveries removed by a lower
--   quantity must not have started.
-- * Add-on: a one-off extra service on one month (marked oneOff), with its own
--   deliveries and price. Adding a service to the plan is part of editing it.
-- * Delete a plan: the plan, its revisions, months, deliveries and month
--   comments are hidden (marked planDeletedAt) and stay in the records and the
--   change history. Refused when any of its months has a payment recorded.
--   Tasks stay on the task board.
--
-- These commands check the caller themselves, then write past the frozen-month
-- guards with transaction-local settings, as the Plan History month commands
-- (20261212100000) do.

-- 1. Frozen-month guard: a month's services and price may change through the
-- edit commands (aitask.edit_month_pricing = the month id), and a deleted
-- plan's records may be marked (aitask.delete_plan = 'allowed').
-- Redefines the guard from 20261212100000_edit_plan_history_months.sql.
create or replace function private.aitask_guard_published_cycle_pricing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cycle public.aitask_entities%rowtype;
  v_client_id text;
  v_frozen text[] := array[
    'serviceItems', 'addonSnapshots', 'discountType', 'discountValue',
    'taxRateBps', 'currency', 'planId', 'planRevision', 'pricingSnapshotId',
    'periodStart', 'periodEnd'
  ];
  v_key text;
  v_ignored text[] := array['updatedAt', 'version'];
begin
  if current_setting('aitask.delete_plan', true) = 'allowed' then
    v_ignored := v_ignored || array['planDeletedAt', 'planDeletedBy'];
  end if;

  if tg_op = 'UPDATE' and new.entity_type = 'service_cycle' then
    if coalesce(old.data ->> 'publishedAt', '') <> '' then
      if old.data ? 'addonSnapshots' and not (new.data ? 'addonSnapshots') then
        new.data := jsonb_set(new.data, '{addonSnapshots}', old.data -> 'addonSnapshots');
      end if;
      foreach v_key in array v_frozen loop
        -- The month job may end a running month early when the next month's
        -- plan starts inside it; only its end date moves, and only earlier.
        if v_key = 'periodEnd'
          and current_setting('aitask.shorten_running_month', true) = old.entity_id
          and (new.data ->> 'periodEnd')::date < (old.data ->> 'periodEnd')::date
          and (new.data ->> 'periodEnd')::date >= (old.data ->> 'periodStart')::date then
          continue;
        end if;
        -- A month's dates may be corrected from Plan History; the price stays.
        if v_key in ('periodStart', 'periodEnd')
          and current_setting('aitask.edit_month_dates', true) = old.entity_id then
          continue;
        end if;
        -- A PM may change a month's services and price through the plan and
        -- add-on commands, which recompute its pricing snapshot.
        if v_key in ('serviceItems', 'discountType', 'discountValue', 'taxRateBps')
          and current_setting('aitask.edit_month_pricing', true) = old.entity_id then
          continue;
        end if;
        if new.data -> v_key is distinct from old.data -> v_key then
          raise check_violation using message = 'A published service cycle keeps its frozen price terms.';
        end if;
      end loop;
    end if;
    return new;
  end if;

  if old.entity_type = 'service_pricing_snapshot' and old.data ->> 'parentType' = 'service_cycle' then
    if tg_op = 'UPDATE'
      and coalesce(current_setting('aitask.edit_month_pricing', true), '') is distinct from old.data ->> 'parentId'
      and (new.data - v_ignored) is distinct from (old.data - v_ignored) then
      raise check_violation using message = 'A service cycle pricing snapshot cannot be changed after creation.';
    end if;
    if tg_op = 'DELETE' then
      select cycle.* into v_cycle
      from public.aitask_entities cycle
      where cycle.workspace_id = old.workspace_id
        and cycle.entity_type = 'service_cycle'
        and cycle.entity_id = old.data ->> 'parentId';
      if coalesce(v_cycle.data ->> 'publishedAt', '') <> '' then
        v_client_id := coalesce(v_cycle.client_id, v_cycle.data ->> 'clientId');
        if v_client_id is not null
          and coalesce(old.client_id, old.data ->> 'clientId', v_client_id) = v_client_id
          and current_setting('aitask.cascade_delete', true) = 'true'
          and current_setting('aitask.command_type', true) = 'client.delete'
          and current_setting('aitask.authorized_client_delete', true) = jsonb_build_object(
            'workspace', old.workspace_id,
            'client', v_client_id,
            'actor', private.aitask_member_id(old.workspace_id)
          )::text then
          return old;
        end if;
        raise check_violation using message = 'A published service cycle keeps its frozen pricing snapshot.';
      end if;
    end if;
  end if;
  return coalesce(new, old);
end;
$$;

revoke all on function private.aitask_guard_published_cycle_pricing() from public, anon, authenticated;

-- 2. The workflow guard keeps a month's services frozen once its workflow
-- tasks exist. The edit commands check per service that those tasks stay
-- valid (same workflow, deliveries kept), so they may change the list.
-- Patched in place: the guard is long and otherwise unchanged.
do $patch$
declare
  v_def text := pg_get_functiondef('private.aitask_guard_workflow_task()'::regprocedure);
  v_old text := 'and old.data->''serviceItems'' is distinct from new.data->''serviceItems''';
  v_new text := 'and old.data->''serviceItems'' is distinct from new.data->''serviceItems''
    and coalesce(current_setting(''aitask.edit_month_pricing'', true), '''') is distinct from new.entity_id';
begin
  if position('aitask.edit_month_pricing' in v_def) > 0 then
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'aitask_guard_workflow_task changed; update 20261214100000 before applying.';
  end if;
  execute replace(v_def, v_old, v_new);
end;
$patch$;

revoke all on function private.aitask_guard_workflow_task() from public, anon, authenticated;

-- 3. A deleted plan's records are hidden from every read.
drop policy if exists "deleted plans stay hidden" on public.aitask_entities;
create policy "deleted plans stay hidden" on public.aitask_entities
  as restrictive for select to authenticated
  using (not (data ? 'planDeletedAt'));

-- 4. Helpers.

-- Who may change plans and their prices: a PM (or a role allowed to manage
-- plans) who sees prices, or a super admin; never a client account.
create or replace function private.aitask_require_plan_editor(p_workspace_id text, p_client_id text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member_id text := private.aitask_member_id(p_workspace_id);
begin
  if v_member_id is null
    or private.aitask_member_role(p_workspace_id) is not distinct from 'Client'
    or not (
      private.aitask_is_super_admin(p_workspace_id)
      or (private.aitask_has_permission(p_workspace_id, 'manageClientPlans')
        and private.aitask_has_permission(p_workspace_id, 'viewServicePrices'))
    ) then
    raise insufficient_privilege using message = 'Only a Project Manager can change plans and add-ons.';
  end if;
  if not private.aitask_can_access_service_client(p_workspace_id, p_client_id) then
    raise insufficient_privilege using message = 'This company is outside your portfolio.';
  end if;
  return v_member_id;
end;
$$;

revoke all on function private.aitask_require_plan_editor(text, text) from public, anon, authenticated;

-- Checks and tidies a list of services. p_min_items is 1 for a plan, 1 for an add-on.
create or replace function private.aitask_clean_service_items(p_items jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_item jsonb;
  v_out jsonb := '[]'::jsonb;
  v_ids text[] := array[]::text[];
  v_id text;
  v_total integer := 0;
  v_quantity integer;
  v_price bigint;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise check_violation using message = 'Add at least one service item.';
  end if;
  if jsonb_array_length(p_items) > 100 then
    raise check_violation using message = 'A plan can have at most 100 services.';
  end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) is distinct from 'object' then
      raise check_violation using message = 'Every service item needs a name and unit.';
    end if;
    v_id := btrim(coalesce(v_item ->> 'id', ''));
    if v_id = '' or length(v_id) > 120 or v_id = any(v_ids) then
      raise check_violation using message = 'Service items must have unique identities.';
    end if;
    v_ids := v_ids || v_id;
    if btrim(coalesce(v_item ->> 'name', '')) = '' or length(v_item ->> 'name') > 160
      or btrim(coalesce(v_item ->> 'unit', '')) = '' or length(v_item ->> 'unit') > 80 then
      raise check_violation using message = 'Every service item needs a name and unit.';
    end if;
    if coalesce(v_item ->> 'quantity', '') !~ '^\d{1,3}$' then
      raise check_violation using message = 'Each service needs a quantity from 1 to 400.';
    end if;
    v_quantity := (v_item ->> 'quantity')::integer;
    if v_quantity < 1 or v_quantity > 400 then
      raise check_violation using message = 'Each service needs a quantity from 1 to 400.';
    end if;
    v_total := v_total + v_quantity;
    if coalesce(v_item ->> 'unitPriceMinor', '') !~ '^\d{1,12}$' then
      raise check_violation using message = 'Unit prices must be non-negative.';
    end if;
    v_price := (v_item ->> 'unitPriceMinor')::bigint;
    if v_item ? 'platforms' and jsonb_typeof(v_item -> 'platforms') is distinct from 'array' then
      raise check_violation using message = 'Platforms must be a list.';
    end if;
    if v_item ? 'workflow' and v_item -> 'workflow' <> 'null'::jsonb
      and jsonb_typeof(v_item -> 'workflow' -> 'steps') is distinct from 'array' then
      raise check_violation using message = 'The task workflow is not valid.';
    end if;
    v_out := v_out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'id', v_id,
      'name', btrim(v_item ->> 'name'),
      'unit', btrim(v_item ->> 'unit'),
      'quantity', v_quantity,
      'unitPriceMinor', v_price,
      'platforms', coalesce(v_item -> 'platforms', '[]'::jsonb),
      'description', nullif(btrim(coalesce(v_item ->> 'description', '')), ''),
      'workflow', case when v_item -> 'workflow' = 'null'::jsonb then null else v_item -> 'workflow' end,
      'oneOff', case when coalesce((v_item ->> 'oneOff')::boolean, false) then true end
    )));
  end loop;
  if v_total > 400 then
    raise check_violation using message = 'A month can have at most 400 deliveries.';
  end if;
  return v_out;
end;
$$;

revoke all on function private.aitask_clean_service_items(jsonb) from public, anon, authenticated;

-- The price lines and totals of a list of services, as src/lib/serviceManagement.ts
-- makePricingSnapshot computes them.
create or replace function private.aitask_price_service_items(
  p_items jsonb, p_discount_type text, p_discount_value bigint, p_tax_rate_bps integer
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_subtotal bigint;
  v_discount bigint;
  v_tax bigint;
  v_taxable bigint;
begin
  if p_discount_type not in ('none', 'percent', 'fixed') then
    raise check_violation using message = 'Choose a valid discount type.';
  end if;
  if p_discount_value is null or p_discount_value < 0 or (p_discount_type = 'percent' and p_discount_value > 10000) then
    raise check_violation using message = 'Choose a valid discount.';
  end if;
  if p_tax_rate_bps is null or p_tax_rate_bps < 0 or p_tax_rate_bps > 10000 then
    raise check_violation using message = 'Choose a tax rate from 0 to 100%.';
  end if;
  select coalesce(sum((item ->> 'quantity')::bigint * (item ->> 'unitPriceMinor')::bigint), 0)
  into v_subtotal
  from jsonb_array_elements(p_items) item;
  v_discount := case p_discount_type
    when 'percent' then round(v_subtotal * p_discount_value / 10000.0)::bigint
    when 'fixed' then least(v_subtotal, p_discount_value)
    else 0 end;
  v_taxable := greatest(0, v_subtotal - v_discount);
  v_tax := round(v_taxable * p_tax_rate_bps / 10000.0)::bigint;
  return jsonb_build_object(
    'currency', 'MYR',
    'itemPrices', (
      select coalesce(jsonb_agg(jsonb_build_object('serviceItemId', item ->> 'id', 'unitPriceMinor', (item ->> 'unitPriceMinor')::bigint)), '[]'::jsonb)
      from jsonb_array_elements(p_items) item
    ),
    'discountType', p_discount_type,
    'discountValue', case when p_discount_type = 'none' then 0 else p_discount_value end,
    'taxRateBps', p_tax_rate_bps,
    'subtotalMinor', v_subtotal,
    'discountMinor', v_discount,
    'taxMinor', v_tax,
    'totalMinor', v_taxable + v_tax
  );
end;
$$;

revoke all on function private.aitask_price_service_items(jsonb, text, bigint, integer) from public, anon, authenticated;

-- Writes a plan's or month's pricing snapshot (updating the one it has).
create or replace function private.aitask_write_pricing_snapshot(
  p_workspace_id text, p_client_id text, p_parent_type text, p_parent_id text, p_snapshot_id text, p_pricing jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id text := nullif(p_snapshot_id, '');
  v_now text := to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if v_id is null then
    select snapshot.entity_id into v_id
    from public.aitask_entities snapshot
    where snapshot.workspace_id = p_workspace_id
      and snapshot.entity_type = 'service_pricing_snapshot'
      and snapshot.data ->> 'parentType' = p_parent_type
      and snapshot.data ->> 'parentId' = p_parent_id
    order by snapshot.entity_id
    limit 1;
  end if;
  if v_id is not null and exists (
    select 1 from public.aitask_entities snapshot
    where snapshot.workspace_id = p_workspace_id and snapshot.entity_type = 'service_pricing_snapshot' and snapshot.entity_id = v_id
  ) then
    update public.aitask_entities
    set data = data || p_pricing || jsonb_build_object('updatedAt', v_now)
    where workspace_id = p_workspace_id and entity_type = 'service_pricing_snapshot' and entity_id = v_id;
    return v_id;
  end if;
  v_id := coalesce(v_id, 'PRICE-' || replace(gen_random_uuid()::text, '-', ''));
  insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
  values (p_workspace_id, 'service_pricing_snapshot', v_id, p_parent_id, p_pricing || jsonb_build_object(
    'id', v_id, 'clientId', p_client_id, 'parentType', p_parent_type, 'parentId', p_parent_id,
    'createdAt', v_now, 'updatedAt', v_now));
  return v_id;
end;
$$;

revoke all on function private.aitask_write_pricing_snapshot(text, text, text, text, text, jsonb) from public, anon, authenticated;

-- Whether a delivery has any work: progress, files or tasks.
create or replace function private.aitask_delivery_started(p_workspace_id text, p_delivery public.aitask_entities)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_delivery.data ->> 'status', 'Planned') <> 'Planned'
    or jsonb_array_length(coalesce(p_delivery.data -> 'taskIds', '[]'::jsonb)) > 0
    or jsonb_array_length(coalesce(p_delivery.data -> 'attachments', '[]'::jsonb)) > 0
    or exists (
      select 1 from public.aitask_entities task
      where task.workspace_id = p_workspace_id
        and task.entity_type = 'task'
        and task.data ->> 'deliverableId' = p_delivery.entity_id
    );
$$;

revoke all on function private.aitask_delivery_started(text, public.aitask_entities) from public, anon, authenticated;

-- Gives a month a new list of services and price: adds deliveries for new
-- quantity, removes unstarted deliveries for lower quantity or removed
-- services, renames untouched delivery titles, and recomputes its pricing.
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
            where item ->> 'id' = old_item ->> 'id'))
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
    'serviceItems', p_items,
    'discountType', v_pricing ->> 'discountType',
    'discountValue', (v_pricing ->> 'discountValue')::bigint,
    'taxRateBps', p_tax_rate_bps,
    'updatedAt', v_now)
  where workspace_id = p_workspace_id and entity_type = 'service_cycle' and entity_id = p_cycle_id;
  perform private.aitask_write_pricing_snapshot(
    p_workspace_id, v_cycle.data ->> 'clientId', 'service_cycle', p_cycle_id,
    v_cycle.data ->> 'pricingSnapshotId', v_pricing);
  perform set_config('aitask.edit_month_pricing', '', true);
end;
$$;

revoke all on function private.aitask_set_month_services(text, text, jsonb, text, bigint, integer) from public, anon, authenticated;

create or replace function private.aitask_month_has_payment(p_workspace_id text, p_cycle_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.aitask_entities payment
    where payment.workspace_id = p_workspace_id
      and payment.entity_type = 'service_cycle_payment'
      and payment.data ->> 'cycleId' = p_cycle_id
      and coalesce(payment.data ->> 'voidedAt', '') = ''
  );
$$;

revoke all on function private.aitask_month_has_payment(text, text) from public, anon, authenticated;

-- 5. Edit a running plan, from this month.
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
    if v_next.data -> 'serviceItems' = v_plan.data -> 'serviceItems'
      and v_next.data -> 'discountType' is not distinct from v_plan.data -> 'discountType'
      and v_next.data -> 'discountValue' is not distinct from v_plan.data -> 'discountValue'
      and v_next.data -> 'taxRateBps' is not distinct from v_plan.data -> 'taxRateBps' then
      update public.aitask_entities
      set data = data || jsonb_build_object('serviceItems', v_items, 'discountType', v_pricing ->> 'discountType',
        'discountValue', (v_pricing ->> 'discountValue')::bigint, 'taxRateBps', p_tax_rate_bps, 'updatedAt', v_now)
      where workspace_id = p_workspace_id and entity_type = 'client_plan' and entity_id = v_next.entity_id;
      perform private.aitask_write_pricing_snapshot(p_workspace_id, v_plan.client_id, 'client_plan', v_next.entity_id, null, v_pricing);
      v_next_result := 'updated';
    else
      v_next_result := 'kept';
    end if;
  end if;

  update public.aitask_entities
  set data = data || jsonb_build_object('name', btrim(p_name), 'serviceItems', v_items,
    'discountType', v_pricing ->> 'discountType', 'discountValue', (v_pricing ->> 'discountValue')::bigint,
    'taxRateBps', p_tax_rate_bps, 'updatedAt', v_now)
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
      -- The month keeps its one-off add-ons.
      select v_items || coalesce(jsonb_agg(item), '[]'::jsonb) into v_month_items
      from jsonb_array_elements(coalesce(v_month.data -> 'serviceItems', '[]'::jsonb)) item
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

revoke all on function public.aitask_edit_running_plan(text, text, text, jsonb, text, bigint, integer) from public, anon;
grant execute on function public.aitask_edit_running_plan(text, text, text, jsonb, text, bigint, integer) to authenticated;

-- 6. One-off add-ons on a month.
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
  v_items := private.aitask_clean_service_items(coalesce(v_cycle.data -> 'serviceItems', '[]'::jsonb) || jsonb_build_array(v_item));

  perform set_config('aitask.command_type', 'service_cycle.addon', true);
  perform set_config('aitask.month_edit', 'allowed', true);
  perform private.aitask_set_month_services(p_workspace_id, p_cycle_id, v_items,
    coalesce(v_cycle.data ->> 'discountType', 'none'), coalesce((v_cycle.data ->> 'discountValue')::bigint, 0),
    coalesce((v_cycle.data ->> 'taxRateBps')::integer, 0));
  perform set_config('aitask.month_edit', '', true);
  perform set_config('aitask.command_type', coalesce(v_command, ''), true);
  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  return jsonb_build_object('ok', true, 'itemId', v_item ->> 'id');
end;
$$;

revoke all on function public.aitask_add_month_addon(text, text, jsonb) from public, anon;
grant execute on function public.aitask_add_month_addon(text, text, jsonb) to authenticated;

create or replace function public.aitask_remove_month_addon(p_workspace_id text, p_cycle_id text, p_item_id text)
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
  select coalesce(jsonb_agg(item), '[]'::jsonb) into v_items
  from jsonb_array_elements(v_cycle.data -> 'serviceItems') item
  where item ->> 'id' <> p_item_id;
  if jsonb_array_length(v_items) = 0 then
    raise check_violation using message = 'A month needs at least one service.';
  end if;

  perform set_config('aitask.command_type', 'service_cycle.addon', true);
  perform set_config('aitask.month_edit', 'allowed', true);
  perform private.aitask_set_month_services(p_workspace_id, p_cycle_id, v_items,
    coalesce(v_cycle.data ->> 'discountType', 'none'), coalesce((v_cycle.data ->> 'discountValue')::bigint, 0),
    coalesce((v_cycle.data ->> 'taxRateBps')::integer, 0));
  perform set_config('aitask.month_edit', '', true);
  perform set_config('aitask.command_type', coalesce(v_command, ''), true);
  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.aitask_remove_month_addon(text, text, text) from public, anon;
grant execute on function public.aitask_remove_month_addon(text, text, text) to authenticated;

-- 7. Delete a plan, with its revisions and months.
create or replace function public.aitask_delete_client_plan(p_workspace_id text, p_plan_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.aitask_entities%rowtype;
  v_member_id text;
  v_lineage text[];
  v_cycles text[];
  v_mark jsonb;
  v_command text := current_setting('aitask.command_type', true);
begin
  select * into v_plan from public.aitask_entities
  where workspace_id = p_workspace_id and entity_type = 'client_plan' and entity_id = p_plan_id
  for update;
  if v_plan.entity_id is null or v_plan.data ? 'planDeletedAt' then
    raise check_violation using message = 'Plan not found.';
  end if;
  v_member_id := private.aitask_require_plan_editor(p_workspace_id, v_plan.client_id);
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':service-client:' || v_plan.client_id, 0));

  v_lineage := private.aitask_plan_lineage(p_workspace_id, p_plan_id);
  select coalesce(array_agg(cycle.entity_id), array[]::text[]) into v_cycles
  from public.aitask_entities cycle
  where cycle.workspace_id = p_workspace_id and cycle.entity_type = 'service_cycle'
    and cycle.data ->> 'planId' = any(v_lineage);

  if exists (
    select 1 from public.aitask_entities payment
    where payment.workspace_id = p_workspace_id
      and payment.entity_type = 'service_cycle_payment'
      and payment.data ->> 'cycleId' = any(v_cycles)
      and coalesce(payment.data ->> 'voidedAt', '') = ''
  ) then
    raise check_violation using message = 'This plan has a payment recorded. Void its payments before deleting the plan.';
  end if;

  v_mark := jsonb_build_object('planDeletedAt',
    to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'planDeletedBy', v_member_id);
  perform set_config('aitask.command_type', 'client_plan.delete', true);
  perform set_config('aitask.month_edit', 'allowed', true);
  perform set_config('aitask.delete_plan', 'allowed', true);

  -- Months stop (Cancelled) and are hidden with their deliveries and comments.
  update public.aitask_entities
  set data = data || v_mark || case when coalesce(data ->> 'status', 'Draft') <> 'Cancelled'
    then jsonb_build_object('status', 'Cancelled') else '{}'::jsonb end
  where workspace_id = p_workspace_id and entity_type = 'service_cycle' and entity_id = any(v_cycles);
  update public.aitask_entities
  set data = data || v_mark
  where workspace_id = p_workspace_id and entity_type in ('deliverable', 'cycle_comment') and cycle_id = any(v_cycles);
  update public.aitask_entities
  set data = data || v_mark
  where workspace_id = p_workspace_id and entity_type = 'service_pricing_snapshot'
    and (data ->> 'parentId' = any(v_cycles) or data ->> 'parentId' = any(v_lineage));
  -- Plans end, so no further month starts from them.
  update public.aitask_entities
  set data = data || v_mark || case when data ->> 'status' in ('Active', 'Paused')
    then jsonb_build_object('status', 'Ended') else '{}'::jsonb end
  where workspace_id = p_workspace_id and entity_type = 'client_plan' and entity_id = any(v_lineage);

  perform set_config('aitask.delete_plan', '', true);
  perform set_config('aitask.month_edit', '', true);
  perform set_config('aitask.command_type', coalesce(v_command, ''), true);
  update public.aitask_workspaces set version = version + 1, updated_at = now() where id = p_workspace_id;
  return jsonb_build_object('ok', true, 'plans', cardinality(v_lineage), 'months', cardinality(v_cycles));
end;
$$;

revoke all on function public.aitask_delete_client_plan(text, text) from public, anon;
grant execute on function public.aitask_delete_client_plan(text, text) to authenticated;
