-- A company deletion removes the cycle and its pricing together. The ordinary
-- snapshot protection must still apply when a published cycle survives.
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
