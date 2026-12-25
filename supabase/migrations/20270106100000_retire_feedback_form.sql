-- Removes the closed launch-week feedback form, which holds no answers.
-- In-app tutorial feedback (aitask_tutorial_feedback) is a different feature and stays.

do $$
begin
  -- The form is open until this runs: stop rather than lose an answer sent since the check.
  if to_regclass('public.aitask_feedback_submissions') is not null
    and exists (select 1 from public.aitask_feedback_submissions) then
    raise exception 'The feedback form has answers; refusing to remove it until they are saved.';
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'aitask-feedback-rate-limit-cleanup';
end;
$$;

-- No cascade: anything unexpected that still depends on these stops the change.
drop function if exists public.aitask_consume_feedback_rate_limit(text, integer, integer);
drop table if exists public.aitask_feedback_rate_limits;
drop table if exists public.aitask_feedback_submissions;
