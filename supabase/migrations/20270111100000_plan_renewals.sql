-- Append-only, scoped to the original plan and company. No changes to contract terms.
create table public.aitask_plan_renewals (
  id uuid primary key,
  workspace_id text not null,
  entity_type text not null default 'client_plan' check(entity_type='client_plan'),
  plan_id text not null,
  client_id text not null,
  actor_id text not null,
  term_end date not null,
  revision integer not null check(revision > 0),
  created_at timestamptz not null default now(),
  stage text not null check(stage in ('review','negotiating','renewed','declined')),
  expected_minor bigint check(expected_minor between 0 and 99999999999),
  reason text not null default '' check(length(reason)<=500),
  check(case when stage='declined' then length(btrim(reason))>0 and expected_minor is null else reason='' end),
  unique(workspace_id,plan_id,revision),
  foreign key(workspace_id,entity_type,plan_id) references public.aitask_entities(workspace_id,entity_type,entity_id) on delete cascade
);
alter table public.aitask_plan_renewals enable row level security;
revoke all on public.aitask_plan_renewals from public,anon,authenticated;
grant select, insert(id,workspace_id,plan_id,client_id,actor_id,term_end,revision,stage,expected_minor,reason)
  on public.aitask_plan_renewals to authenticated;

create policy renewal_scope on public.aitask_plan_renewals as restrictive for all to authenticated using (
  (private.aitask_is_super_admin(workspace_id) or private.aitask_member_role(workspace_id)='Project Manager')
  and private.aitask_has_permission(workspace_id,'viewServicePrices')
  and private.aitask_can_access_service_client(workspace_id,client_id)
  and exists(select 1 from public.aitask_entities e where e.workspace_id=aitask_plan_renewals.workspace_id
    and e.entity_type='client_plan' and e.entity_id=aitask_plan_renewals.plan_id
    and e.data->>'clientId'=aitask_plan_renewals.client_id)
);
create policy renewal_read on public.aitask_plan_renewals for select to authenticated using(true);
create policy renewal_add on public.aitask_plan_renewals for insert to authenticated with check (
  actor_id=private.aitask_member_id(workspace_id)
  and exists(select 1 from public.aitask_entities e where e.workspace_id=aitask_plan_renewals.workspace_id
    and e.entity_type='client_plan' and e.entity_id=aitask_plan_renewals.plan_id and e.data->>'status'='Active'
    and e.data->>'contractEndDate'=aitask_plan_renewals.term_end::text)
);
