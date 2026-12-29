-- Append-only internal notes. A deleted billing month takes its reminders with it.
create table public.aitask_payment_followups (
  id uuid primary key,
  workspace_id text not null,
  entity_type text not null default 'service_cycle' check (entity_type = 'service_cycle'),
  cycle_id text not null,
  client_id text not null,
  actor_id text not null,
  created_at timestamptz not null default now(),
  next_date date,
  note text not null check (length(note) <= 1000),
  foreign key (workspace_id, entity_type, cycle_id)
    references public.aitask_entities(workspace_id, entity_type, entity_id) on delete cascade
);
create index aitask_followup_month on public.aitask_payment_followups(workspace_id,entity_type,cycle_id,created_at desc);
alter table public.aitask_payment_followups enable row level security;
revoke all on public.aitask_payment_followups from public, anon, authenticated;
grant select, insert(id,workspace_id,cycle_id,client_id,actor_id,next_date,note)
  on public.aitask_payment_followups to authenticated;

create policy followup_scope on public.aitask_payment_followups as restrictive
for all to authenticated using (
  private.aitask_member_id(workspace_id) is not null
  and private.aitask_member_role(workspace_id) <> 'Client'
  and private.aitask_has_permission(workspace_id,'viewServicePrices')
  and private.aitask_can_access_service_client(workspace_id,client_id)
  and exists (select 1 from public.aitask_entities e
    where e.workspace_id=aitask_payment_followups.workspace_id and e.entity_type='service_cycle'
      and e.entity_id=aitask_payment_followups.cycle_id
      and e.data->>'clientId'=aitask_payment_followups.client_id
      and e.data->>'status' in ('Published','Completed'))
);
create policy followup_read on public.aitask_payment_followups for select to authenticated using (true);
create policy followup_add on public.aitask_payment_followups for insert to authenticated with check (
  actor_id=private.aitask_member_id(workspace_id)
  and private.aitask_has_permission(workspace_id,'manageServiceCycles')
);

-- Give the PM a narrow projection of existing history, never the source documents.
create function private.aitask_pm_changes(p_workspace_id text, p_client_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  if not coalesce((select auth.uid()) is not null
      and private.aitask_member_role(p_workspace_id) = 'Project Manager'
      and private.aitask_can_access_service_client(p_workspace_id,p_client_id)
      and private.aitask_has_permission(p_workspace_id,'viewServicePrices'),false)
  then return '[]'::jsonb; end if;

  select coalesce(jsonb_agg(event order by changed desc), '[]'::jsonb) into result
  from (
    select h.occurred_at changed, jsonb_build_object(
      'id',h.id,'at',h.occurred_at,'actor',h.actor_snapshot->>'name',
      'name',case e.entity_type when 'task' then e.data->>'title'
        when 'project' then e.data->>'projectName' when 'client_plan' then e.data->>'name'
        else parent.data->>'periodStart' end,
      'changes',diff.changes
    ) event
    from public.aitask_entities e join public.aitask_entity_history h
      on (e.workspace_id,e.entity_type,e.entity_id)=(h.workspace_id,h.entity_type,h.entity_id)
    left join public.aitask_entities parent on parent.workspace_id=e.workspace_id
      and parent.entity_type='service_cycle' and parent.entity_id=e.data->>'parentId'
      and parent.data->>'clientId'=p_client_id
    cross join lateral (
      select jsonb_agg(jsonb_build_object('field',k,'before',h.before_data->>k,'after',h.after_data->>k)) changes
      from unnest(case e.entity_type
        when 'task' then array['assignedTo','secondaryAssigneeId','startDate','dueDate','status']
        when 'client_plan' then array['name','sourcePackageId']
        when 'project' then array['projectName','deadline','status','isInfluencerProject']
        else array['totalMinor'] end) fields(k)
      where h.before_data->>k is distinct from h.after_data->>k
    ) diff
    where e.workspace_id=p_workspace_id and e.data->>'clientId'=p_client_id
      and h.action='update' and h.before_data->>'clientId'=p_client_id and h.after_data->>'clientId'=p_client_id
      and case e.entity_type
        when 'task' then private.aitask_can_view_task(p_workspace_id,e.entity_id)
        when 'client_plan' then true
        when 'project' then private.aitask_can_manage_project(p_workspace_id,e.entity_id)
        when 'service_pricing_snapshot' then e.data->>'parentType'='service_cycle' and parent.entity_id is not null
        else false end
      and diff.changes is not null
    order by h.occurred_at desc,h.id desc limit 100
  ) events;
  return result;
end;
$$;
revoke all on function private.aitask_pm_changes(text,text) from public, anon, authenticated;
grant execute on function private.aitask_pm_changes(text,text) to authenticated;

create function public.aitask_get_pm_changes(p_workspace_id text, p_client_id text)
returns jsonb language sql stable set search_path = '' as $$
  select private.aitask_pm_changes(p_workspace_id,p_client_id);
$$;
revoke all on function public.aitask_get_pm_changes(text,text) from public, anon, authenticated;
grant execute on function public.aitask_get_pm_changes(text,text) to authenticated;
