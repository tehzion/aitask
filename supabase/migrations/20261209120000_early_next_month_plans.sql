-- Next month's plan may start early, inside the running month (client
-- feedback, 9 Dec 2026). The PM picks any date from the day after the running
-- month began; when that plan is scheduled, the running month ends the day
-- before and the new month starts on the chosen date. The running month keeps
-- its tasks, deliverables and frozen price; only its end date moves.
--
-- Redefines the month job from 20261203120000_manual_next_month_plans.sql and
-- the published-month price guard from
-- 20261202055006_allow_published_pricing_in_company_cascade.sql.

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
begin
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
        if new.data -> v_key is distinct from old.data -> v_key then
          raise check_violation using message = 'A published service cycle keeps its frozen price terms.';
        end if;
      end loop;
    end if;
    return new;
  end if;

  if old.entity_type = 'service_pricing_snapshot' and old.data ->> 'parentType' = 'service_cycle' then
    if tg_op = 'UPDATE'
      and (new.data - 'updatedAt' - 'version') is distinct from (old.data - 'updatedAt' - 'version') then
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

create or replace function private.aitask_generate_due_service_cycles(
  p_workspace_id text,
  p_today date default ((now() at time zone 'Asia/Kuala_Lumpur')::date)
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.aitask_entities%rowtype;
  v_revision public.aitask_entities%rowtype;
  v_start date;
  v_next date;
  v_end date;
  v_cycle_id text;
  v_deliverable_id text;
  v_price_id text;
  v_cycle_data jsonb;
  v_item jsonb;
  v_count integer := 0;
  v_command_id uuid := gen_random_uuid();
  v_early date;
  v_running_start date;
  v_running_id text;
begin
  for v_plan in
    select active_plan.*
    from public.aitask_entities active_plan
    where active_plan.workspace_id = p_workspace_id
      and active_plan.entity_type = 'client_plan'
      and active_plan.data ->> 'status' = 'Active'
      and (
        coalesce(nullif(active_plan.data ->> 'nextCycleStart', '')::date, nullif(active_plan.data ->> 'startDate', '')::date) <= p_today
        -- or a next-month plan scheduled to start early, on or before today
        or exists (
          select 1 from public.aitask_entities early
          where early.workspace_id = p_workspace_id
            and early.entity_type = 'client_plan'
            and early.data ->> 'status' = 'Draft'
            and early.data ->> 'revisionScheduleStatus' = 'scheduled'
            and early.data ->> 'supersedesPlanId' = active_plan.entity_id
            and coalesce(early.data ->> 'effectiveFromCycleStart', '') ~ '^\d{4}-\d{2}-\d{2}$'
            and (early.data ->> 'effectiveFromCycleStart')::date <= p_today
        )
      )
    order by active_plan.entity_id
  loop
    perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':service-client:' || v_plan.client_id, 0));
    select *
    into v_plan
    from public.aitask_entities
    where workspace_id = p_workspace_id
      and entity_type = 'client_plan'
      and entity_id = v_plan.entity_id
      and data ->> 'status' = 'Active'
    for update;
    if not found then
      continue;
    end if;

    v_start := coalesce(nullif(v_plan.data ->> 'nextCycleStart', '')::date, nullif(v_plan.data ->> 'startDate', '')::date);

    -- A next-month plan may start early, inside the running month (client
    -- feedback, 9 Dec 2026). The running month then ends the day before the
    -- chosen date; its work and its frozen price stay as they are.
    select (early.data ->> 'effectiveFromCycleStart')::date
    into v_early
    from public.aitask_entities early
    where early.workspace_id = p_workspace_id
      and early.entity_type = 'client_plan'
      and early.data ->> 'status' = 'Draft'
      and early.data ->> 'revisionScheduleStatus' = 'scheduled'
      and early.data ->> 'supersedesPlanId' = v_plan.entity_id
      and coalesce(early.data ->> 'effectiveFromCycleStart', '') ~ '^\d{4}-\d{2}-\d{2}$'
      and (early.data ->> 'effectiveFromCycleStart')::date <= p_today
    order by coalesce((early.data ->> 'revision')::integer, 1) desc
    limit 1;
    if v_early is not null and v_early < v_start then
      select running.entity_id, (running.data ->> 'periodStart')::date
      into v_running_id, v_running_start
      from public.aitask_entities running
      where running.workspace_id = p_workspace_id
        and running.entity_type = 'service_cycle'
        and running.data ->> 'planId' = v_plan.entity_id
        and coalesce(running.data ->> 'status', '') <> 'Cancelled'
        and (running.data ->> 'periodStart')::date < v_start
        and (running.data ->> 'periodEnd')::date >= v_start - 1
      order by (running.data ->> 'periodStart')::date desc
      limit 1;
      -- Only inside the running month: never on or before its first day.
      if v_running_id is not null and v_early > v_running_start then
        perform set_config('aitask.shorten_running_month', v_running_id, true);
        update public.aitask_entities
        set data = jsonb_set(jsonb_set(data, '{periodEnd}', to_jsonb((v_early - 1)::text)), '{updatedAt}', to_jsonb(now()::text))
        where workspace_id = p_workspace_id
          and entity_type = 'service_cycle'
          and entity_id = v_running_id;
        perform set_config('aitask.shorten_running_month', '', true);
        insert into public.aitask_audit_events(
          workspace_id, actor_member_id, command_id, action, entity_type,
          entity_id, changed_fields, metadata
        )
        values (
          p_workspace_id, null, v_command_id, 'update', 'service_cycle',
          v_running_id, array['periodEnd'],
          jsonb_build_object('source', 'cron', 'reason', 'next month plan starts early', 'planId', v_plan.entity_id, 'newStart', v_early)
        );
        v_start := v_early;
      end if;
    end if;

    while v_start <= p_today loop
      select *
      into v_revision
      from public.aitask_entities
      where workspace_id = p_workspace_id
        and entity_type = 'client_plan'
        and data ->> 'status' = 'Draft'
        and data ->> 'revisionScheduleStatus' = 'scheduled'
        and data ->> 'supersedesPlanId' = v_plan.entity_id
        and nullif(data ->> 'effectiveFromCycleStart', '')::date <= p_today
      order by coalesce((data ->> 'revision')::integer, 1) desc
      limit 1
      for update;

      -- No next-month plan written and scheduled: stop here. The plan keeps
      -- its open start date, so a plan written late starts right after the
      -- previous month with no gap.
      if not found then
        exit;
      end if;

      -- A plan scheduled for a later date skips the months before it.
      v_start := greatest(v_start, (v_revision.data ->> 'effectiveFromCycleStart')::date);

      update public.aitask_entities
      set data = jsonb_set(jsonb_set(data, '{status}', '"Ended"'::jsonb), '{updatedAt}', to_jsonb(now()::text))
      where workspace_id = p_workspace_id
        and entity_type = 'client_plan'
        and entity_id = v_plan.entity_id;

      update public.aitask_entities
      set data = jsonb_set(
        jsonb_set(
          jsonb_set(data, '{status}', '"Active"'::jsonb),
          '{nextCycleStart}', to_jsonb(v_start::text)
        ),
        '{updatedAt}', to_jsonb(now()::text)
      )
      where workspace_id = p_workspace_id
        and entity_type = 'client_plan'
        and entity_id = v_revision.entity_id;

      select *
      into v_plan
      from public.aitask_entities
      where workspace_id = p_workspace_id
        and entity_type = 'client_plan'
        and entity_id = v_revision.entity_id;

      v_next := private.aitask_next_billing_date(v_start, coalesce((v_plan.data ->> 'billingDay')::integer, 1));
      v_end := v_next - 1;
      v_cycle_id := 'CY-' || replace(gen_random_uuid()::text, '-', '');
      v_price_id := 'PRICE-' || replace(gen_random_uuid()::text, '-', '');
      v_cycle_data := jsonb_build_object(
        'id', v_cycle_id,
        'clientId', v_plan.client_id,
        'clientName', v_plan.data ->> 'clientName',
        'planId', v_plan.entity_id,
        'planRevision', coalesce((v_plan.data ->> 'revision')::integer, 1),
        'periodStart', v_start,
        'periodEnd', v_end,
        'status', 'Draft',
        'currency', 'MYR',
        'pricingSnapshotId', v_price_id,
        'serviceItems', coalesce(v_plan.data -> 'serviceItems', '[]'::jsonb),
        'addonSnapshots', (
          select coalesce(jsonb_agg(addon.data order by addon.entity_id), '[]'::jsonb)
          from public.aitask_entities addon
          where addon.workspace_id = p_workspace_id
            and addon.entity_type = 'addon'
            and addon.client_id = v_plan.client_id
            and addon.data ->> 'billingMode' = 'monthly'
            and coalesce((addon.data ->> 'isActive')::boolean, false)
            and (addon.data ->> 'effectiveFrom')::date <= v_start
            and (
              coalesce(addon.data ->> 'effectiveUntil', '') = ''
              or (addon.data ->> 'effectiveUntil')::date >= v_start
            )
        ),
        'discountType', 'none',
        'discountValue', 0,
        'taxRateBps', 0,
        'createdAt', now(),
        'updatedAt', now()
      );

      insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
      values (p_workspace_id, 'service_cycle', v_cycle_id, v_plan.entity_id, v_cycle_data)
      on conflict do nothing;

      if found then
        insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
        select p_workspace_id, 'service_pricing_snapshot', v_price_id, v_cycle_id,
          jsonb_set(
            jsonb_set(
              jsonb_set(
                jsonb_set(
                  jsonb_set(price.data, '{id}', to_jsonb(v_price_id)),
                  '{parentType}', '"service_cycle"'::jsonb
                ),
                '{parentId}', to_jsonb(v_cycle_id)
              ),
              '{createdAt}', to_jsonb(now()::text)
            ),
            '{updatedAt}', to_jsonb(now()::text)
          )
        from public.aitask_entities price
        where price.workspace_id = p_workspace_id
          and price.entity_type = 'service_pricing_snapshot'
          and price.data ->> 'parentId' = v_plan.entity_id
        limit 1;

        for v_item in
          select value from jsonb_array_elements(coalesce(v_plan.data -> 'serviceItems', '[]'::jsonb))
        loop
          for v_slot in 1..greatest(0, least(500, coalesce((v_item ->> 'quantity')::integer, 0))) loop
            v_deliverable_id := 'DL-' || replace(gen_random_uuid()::text, '-', '');
            insert into public.aitask_entities(workspace_id, entity_type, entity_id, parent_id, data)
            values (
              p_workspace_id,
              'deliverable',
              v_deliverable_id,
              v_cycle_id,
              jsonb_build_object(
                'id', v_deliverable_id,
                'clientId', v_plan.client_id,
                'clientName', v_plan.data ->> 'clientName',
                'planId', v_plan.entity_id,
                'cycleId', v_cycle_id,
                'serviceItemId', v_item ->> 'id',
                'sequence', v_slot,
                'title', (v_item ->> 'name') || ' ' || v_slot,
                'status', 'Planned',
                'taskIds', '[]'::jsonb,
                'attachments', '[]'::jsonb,
                'createdAt', now(),
                'updatedAt', now()
              )
            );
          end loop;
        end loop;

        v_count := v_count + 1;
        insert into public.aitask_audit_events(
          workspace_id, actor_member_id, command_id, action, entity_type,
          entity_id, changed_fields, metadata
        )
        values (
          p_workspace_id, null, v_command_id, 'insert', 'service_cycle',
          v_cycle_id, array['periodStart', 'periodEnd', 'status'],
          jsonb_build_object('source', 'cron', 'planId', v_plan.entity_id, 'revision', v_plan.data ->> 'revision')
        );
      end if;

      v_start := v_next;
    end loop;

    update public.aitask_entities
    set data = jsonb_set(
      jsonb_set(data, '{nextCycleStart}', to_jsonb(v_start::text)),
      '{updatedAt}', to_jsonb(now()::text)
    )
    where workspace_id = p_workspace_id
      and entity_type = 'client_plan'
      and entity_id = v_plan.entity_id
      and data ->> 'status' = 'Active'
      -- A plan waiting for its next-month plan is left untouched each night.
      and data ->> 'nextCycleStart' is distinct from v_start::text;
  end loop;

  if v_count > 0 then
    update public.aitask_workspaces
    set version = version + 1, updated_at = now()
    where id = p_workspace_id;
  end if;
  return v_count;
end;
$$;

revoke all on function private.aitask_generate_due_service_cycles(text, date) from public, anon, authenticated;
grant execute on function private.aitask_generate_due_service_cycles(text, date) to service_role;
