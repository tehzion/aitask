-- Signing in loads the workflow task context, which builds review inputs for
-- every task. The input helpers only return rows for internal review steps,
-- but they scanned the whole task table for every task first, which made the
-- context call slow enough to hit the 8 second statement timeout under load and
-- fail sign-in. Check the step kind first and keep the original bodies as-is.

alter function private.aitask_task_review_input_links(text, jsonb)
  rename to aitask_task_review_input_links_for_step;
alter function private.aitask_task_review_input_files(text, jsonb)
  rename to aitask_task_review_input_files_for_step;

create function private.aitask_task_review_input_links(p_workspace text, p_task jsonb)
returns jsonb
language sql
security definer
set search_path to ''
as $$
  select case
    when private.aitask_workflow_step(p_workspace, p_task)->>'kind' = 'internal_review'
      then private.aitask_task_review_input_links_for_step(p_workspace, p_task)
    else '[]'::jsonb
  end;
$$;

create function private.aitask_task_review_input_files(p_workspace text, p_task jsonb)
returns jsonb
language sql
security definer
set search_path to ''
as $$
  select case
    when private.aitask_workflow_step(p_workspace, p_task)->>'kind' = 'internal_review'
      then private.aitask_task_review_input_files_for_step(p_workspace, p_task)
    else '[]'::jsonb
  end;
$$;

revoke all on function private.aitask_task_review_input_links(text, jsonb) from public, anon, authenticated;
revoke all on function private.aitask_task_review_input_files(text, jsonb) from public, anon, authenticated;
