-- Leftovers found by the December 2026 database review. None of them blocks
-- a save. Each step checks the row again and does nothing if it has changed,
-- so this is also a no-op on a database without these records.

-- 1. Three price records of a company that was deleted in full. The company
--    and the plan or months they priced are gone.
delete from public.aitask_entities price
where price.entity_type = 'service_pricing_snapshot'
  and price.entity_id in ('PRICE-1792042576768-33nel', 'PRICE-1792042581136-0ee70', 'PRICE-e68516113e284a9e82625de52b2a3aad')
  and not exists (
    select 1 from public.aitask_entities parent
    where parent.workspace_id = price.workspace_id
      and parent.entity_type in ('client_plan', 'service_cycle')
      and parent.entity_id = price.data ->> 'parentId')
  and not exists (
    select 1 from public.aitask_entities client
    where client.workspace_id = price.workspace_id
      and client.entity_type = 'client'
      and client.entity_id = price.data ->> 'clientId');

-- 2. A delivery of a deleted plan still lists tasks that were deleted. Keep
--    the tasks that exist, in the same order.
update public.aitask_entities delivery
set data = jsonb_set(delivery.data, '{taskIds}', kept.ids)
from (
  select listed.workspace_id, listed.entity_id,
    coalesce(jsonb_agg(link.id order by link.place) filter (where task.entity_id is not null), '[]'::jsonb) as ids
  from public.aitask_entities listed
  cross join lateral jsonb_array_elements_text(listed.data -> 'taskIds') with ordinality link(id, place)
  left join public.aitask_entities task
    on task.workspace_id = listed.workspace_id and task.entity_type = 'task' and task.entity_id = link.id
  where listed.entity_type = 'deliverable' and listed.entity_id = 'DL-1793686201730-y1d53'
    and listed.data ? 'planDeletedAt'
  group by listed.workspace_id, listed.entity_id
) kept
where delivery.workspace_id = kept.workspace_id
  and delivery.entity_type = 'deliverable'
  and delivery.entity_id = kept.entity_id
  and delivery.data -> 'taskIds' is distinct from kept.ids;

-- 3. A finished task points to its delivery, but the delivery does not list
--    the task. Add it to the list.
update public.aitask_entities delivery
set data = jsonb_set(delivery.data, '{taskIds}', coalesce(delivery.data -> 'taskIds', '[]'::jsonb) || to_jsonb(task.entity_id))
from public.aitask_entities task
where task.entity_type = 'task' and task.entity_id = 'T-1790595314557-f87a4'
  and delivery.workspace_id = task.workspace_id
  and delivery.entity_type = 'deliverable' and delivery.entity_id = 'DL-1790595181519-2bv5h'
  and task.data ->> 'deliverableId' = delivery.entity_id
  and task.data ->> 'clientId' = delivery.data ->> 'clientId'
  and not coalesce(delivery.data -> 'taskIds', '[]'::jsonb) ? task.entity_id;
