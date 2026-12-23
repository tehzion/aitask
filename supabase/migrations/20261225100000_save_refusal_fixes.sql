-- 1. A refused task, project or company save said only "The command contains
--    invalid data.", so nobody could tell which rule refused it. Return the
--    guard's own short message, as aitask_execute_service_command has done
--    since 20261116081813. Built-in constraint errors keep the generic text so
--    table and constraint names never reach the browser.
do $migration$
declare
  target record;
  definition text;
  anchor text;
begin
  for target in
    select * from (values
      ('public.aitask_execute_command_legacy(text,uuid,text,jsonb)', 'The command contains invalid data.'),
      ('private.aitask_delete_client_cascade(text,uuid,jsonb,bigint)', 'The company deletion contains invalid data.')
    ) as targets(signature, generic)
  loop
    definition := pg_get_functiondef(target.signature::regprocedure);
    anchor := substring(definition from 'when check_violation or not_null_violation or invalid_text_representation then\s+return jsonb_build_object\([^;]+;');
    if anchor is null or position(quote_literal(target.generic) in anchor) = 0 then
      raise exception '%: expected the generic invalid-data handler', target.signature;
    end if;
    execute replace(definition, anchor, format($handler$when check_violation then
    return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', case
      when sqlerrm like 'new row for relation%%' or length(sqlerrm) > 300 then %1$L
      else sqlerrm end);
  when not_null_violation or invalid_text_representation then
    return jsonb_build_object('ok', false, 'code', 'VALIDATION', 'error', %1$L);$handler$, target.generic));
  end loop;
end;
$migration$;

-- 2. Renaming a company writes the new name on all its tasks in one save. One
--    task in a closed project refused the whole rename. Let the new company
--    name through, and nothing else. aitask.client_renames is set by the
--    command itself from the company change in the same save.
create or replace function private.aitask_guard_closed_project_task()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_workspace text := coalesce(new.workspace_id, old.workspace_id);
  v_data jsonb := case when tg_op = 'DELETE' then old.data else new.data end;
  v_project text;
  v_renamed_from text;
begin
  if coalesce(new.entity_type, old.entity_type) <> 'task' or (select auth.uid()) is null then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;
  v_project := nullif(btrim(v_data ->> 'projectId'), '');
  if private.aitask_project_is_closed(v_workspace, v_project)
    or (tg_op = 'UPDATE' and private.aitask_project_is_closed(old.workspace_id, nullif(btrim(old.data ->> 'projectId'), ''))) then
    if tg_op = 'UPDATE' then
      v_renamed_from := coalesce(nullif(current_setting('aitask.client_renames', true), ''), '{}')::jsonb
        ->> lower(btrim(coalesce(new.data ->> 'clientName', '')));
      -- Fields the app leaves out are kept as stored; a changed one refuses the save.
      if v_renamed_from is not null
        and v_renamed_from = lower(btrim(coalesce(old.data ->> 'clientName', '')))
        and not exists (
          select 1 from jsonb_each(new.data) field
          where field.key not in ('clientName', 'projectName', 'updatedAt')
            and nullif(field.value, 'null'::jsonb) is distinct from nullif(old.data -> field.key, 'null'::jsonb)
        ) then
        new.data := old.data || jsonb_strip_nulls(jsonb_build_object(
          'clientName', new.data -> 'clientName',
          'projectName', new.data -> 'projectName',
          'updatedAt', new.data -> 'updatedAt'));
        return new;
      end if;
    end if;
    raise check_violation using message = 'Reopen the closed project before modifying its tasks.';
  end if;
  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$function$;

-- 3. The app offers an HOD "Edit" on their own month comment (since
--    23 Nov 2026), but this guard only ever let them change its files. Allow
--    the text too, on their own comment only. Plain Staff are unchanged.
do $migration$
declare
  definition text := pg_get_functiondef('private.aitask_guard_scoped_staff_service_write()'::regprocedure);
  anchor text := '        or (old.data - array[''attachments'', ''updatedAt'']::text[])
          is distinct from (new.data - array[''attachments'', ''updatedAt'']::text[])';
  replacement text := '        or (old.data - array[''attachments'', ''text'', ''updatedAt'']::text[])
          is distinct from (new.data - array[''attachments'', ''text'', ''updatedAt'']::text[])
        or (new.data -> ''text'' is distinct from old.data -> ''text'' and (
          not private.aitask_is_hod(v_workspace_id)
          or jsonb_typeof(new.data -> ''text'') is distinct from ''string''
          or btrim(new.data ->> ''text'') = ''''
          or length(new.data ->> ''text'') > 10000))';
begin
  if (length(definition) - length(replace(definition, anchor, ''))) / length(anchor) <> 1 then
    raise exception 'aitask_guard_scoped_staff_service_write: expected one comment update guard';
  end if;
  execute replace(definition, anchor, replacement);
end;
$migration$;

-- 4. When a project's team member was removed, suspended or changed role, every
--    later save of that project was refused, even for an unrelated field. Check
--    only the seats a save adds. A stale seat gives no access by itself, and
--    once cleared it cannot be taken back.
do $migration$
declare
  definition text;
  target record;
begin
  definition := pg_get_functiondef('private.aitask_guard_project_membership_scope()'::regprocedure);
  for target in
    select * from (values
      ('v_pm', 'projectManagerIds'), ('v_hod', 'hodMemberIds'), ('v_staff', 'staffMemberIds')
    ) as targets(variable, field)
  loop
    if (length(definition) - length(replace(definition, 'jsonb_array_elements_text(' || target.variable || ') a(id) left join', '')))
      <> length('jsonb_array_elements_text(' || target.variable || ') a(id) left join') then
      raise exception 'aitask_guard_project_membership_scope: expected one % check', target.field;
    end if;
    definition := replace(definition, 'jsonb_array_elements_text(' || target.variable || ') a(id) left join',
      format('(select seat.id from jsonb_array_elements_text(%s) seat(id) where not (tg_op=''UPDATE'' and coalesce(old.data->%L,''[]''::jsonb) ? seat.id)) a(id) left join',
        target.variable, target.field));
  end loop;
  execute definition;

  definition := pg_get_functiondef('private.aitask_validate_project_management()'::regprocedure);
  if (length(definition) - length(replace(definition, 'where member.id is null or member.role<>''Staff'' or member.is_super_admin', '')))
    <> length('where member.id is null or member.role<>''Staff'' or member.is_super_admin')
    or position('or auth_user.id is null or auth_user.banned_until>now()) into v_invalid;' in definition) = 0 then
    raise exception 'aitask_validate_project_management: expected one Staff seat check';
  end if;
  definition := replace(definition, 'where member.id is null or member.role<>''Staff'' or member.is_super_admin',
    'where not (tg_op=''UPDATE'' and coalesce(old.data->''staffMemberIds'',''[]''::jsonb) ? assignment.member_id)
      and (member.id is null or member.role<>''Staff'' or member.is_super_admin');
  definition := replace(definition, 'or auth_user.id is null or auth_user.banned_until>now()) into v_invalid;',
    'or auth_user.id is null or auth_user.banned_until>now())) into v_invalid;');
  execute definition;
end;
$migration$;
