begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

create function pg_temp.on_time(p jsonb) returns text language sql as $$
  select private.aitask_client_task_projection('{"id":"T","isCompleted":true,"dueDate":"2026-11-10"}'::jsonb || p)->>'finishedOnTime';
$$;

select is(pg_temp.on_time('{"completedAt":"2026-11-14T02:00:00Z","workState":{"handedInAt":"2026-11-10T15:59:00Z"}}'),'true','Handed in on the due date counts as on time, whenever it was approved');
select is(pg_temp.on_time('{"completedAt":"2026-11-10T16:00:00Z"}'),'false','The day is judged in Malaysia time');
select is(pg_temp.on_time('{"isCompleted":false,"status":"In Progress","completedAt":"2026-11-09T02:00:00Z"}'),null,'Open work has no answer yet');
select is(pg_temp.on_time('{"dueDate":"","completedAt":"2026-11-09T02:00:00Z"}'),null,'Work without a due date is not judged');
select is(pg_temp.on_time('{"completedAt":"not a date"}'),null,'A bad date does not break the portal');
select is(pg_temp.on_time('{"status":"Cancelled","completedAt":"2026-11-09T02:00:00Z"}'),null,'Cancelled work is not judged');
select ok(private.aitask_client_task_projection('{"id":"T","isCompleted":true,"dueDate":"2026-11-10","assignedTo":"staff","workState":{"handedInAt":"2026-11-09T02:00:00Z","acceptedBy":"staff"}}')::text !~ 'staff|workState|handedInAt','The answer carries no hand-in time or staff id');
select is(private.aitask_client_deliverable_projection('w','{"id":"d","status":"Delivered","deliveredAt":"2026-11-10T01:00:00Z","createdBy":"staff"}'),'{"id":"d","status":"Delivered","deliveredAt":"2026-11-10T01:00:00Z"}'::jsonb,'A client gets the delivery date and nothing internal');
select ok(not private.aitask_client_deliverable_projection('w','{"id":"d","status":"Ready"}') ? 'deliveredAt','Undelivered work has no date');

select * from finish();
rollback;
