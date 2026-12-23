# When the database refuses a save

Date: 23 December 2026. Production was read only. Nothing was changed there.

## Summary

- **Five faults were proven and fixed on this branch.** Each has a test that failed before the fix and passes after it.
- **No live record is blocked by them today.** They wait for an ordinary event: a closed project, a role change, a suspended account.
- **Most refusals are correct** and stay as they are.
- **One fix widens a permission** (an HOD may correct their own month comment). It needs approval before release.

"Proven" means a test or a live query showed it. "By reading" means the code says so and it was not run.

## Faults fixed

Ranked by effect on users. Fixes 1 to 4 are in `supabase/migrations/20261225100000_save_refusal_fixes.sql`, tested by `supabase/tests/database/save_refusal_fixes.test.sql`.

| # | What a person met | Cause | Fix |
|---|---|---|---|
| 1 | A refused task, project or company save said only "The command contains invalid data." Refusal codes could not tell one rule from another. | `aitask_execute_command_legacy` and `aitask_delete_client_cascade` replaced every rule's message. | Return the rule's own short message. Built-in constraint errors stay generic, so table names do not leak. |
| 2 | Renaming a company failed completely if any of its tasks was in a Closed project. | The rename rewrites the name on every task in one save, and `aitask_guard_closed_project_task` refused that one. | The new company name may pass, only when the same save renames that company. Every other change to a closed project's task is still refused. |
| 3 | After a team member was suspended, removed or given another role, every later save of their project failed, even a new deadline. | Two project rules checked all seats on every save. | Check only the seats a save adds (tested for suspension and role change; a removed person takes the same path). An invalid person still cannot be added, and a cleared seat cannot be taken back. |
| 4 | An HOD saw Edit on their own month comment, and the save was refused. | The app allowed it from 23 November. The database rule from 2 October did not. | An HOD may change the text of their own comment. Staff are still limited to files. |
| 5 | A save the database would never accept was kept for retry and blocked later saves. | `commandErrorCode` in `src/lib/secureWorkspace.ts` treated bad values (class 22), some broken rules (class 23) and plain refusals (`P0001`) as temporary. | They now count as refused. Lost connections, timeouts, deadlocks and full connection pools are still retried. |

Fix 4 reverses an existing test in `hod_service_execution.test.sql`, which had pinned "scoped HOD cannot rewrite an existing cycle comment". The other choice is to hide the button and keep the old rule.

## Refusal map

A save passes through these layers. Any one can refuse it, and each command is all or nothing.

| Layer | Where | Typical refusals |
|---|---|---|
| Command | `aitask_execute_command`, `aitask_execute_service_command`, `aitask_execute_payment_command` | Not signed in, wrong record type for the command, more than 500 records, version conflict |
| Permission | `private.aitask_can_mutate_entity` | Role, portfolio, project seat |
| Tasks | `aitask_guard_task_*`, `aitask_task_assignment_is_valid`, `aitask_guard_closed_project_task` | Stage order, reviewer, assignee, closed project |
| Projects | `aitask_validate_project_management`, `aitask_guard_project_membership_scope` | Status order, closing checklist, team seats, milestones |
| Plans, months, deliveries | service guards and price freeze | Published prices, parent company, delivery not ready |
| Comments and notices | scoped Staff guards, notification audience rules | Someone else's comment, wrong audience |
| Members | member guards and member commands | Only the Super Admin changes roles and security fields |
| Plan editing | `aitask_*_plan`, `aitask_*_month*` commands | Outside the edit window, payment recorded, overlapping dates |

`scripts/find-refusal.mjs` turns a refusal code from the log into the rule that caused it. After fix 1 it also works for tasks, projects and companies.

## Rules that are right to refuse

- Prices of a published month, pricing snapshots and payment receipts cannot be rewritten.
- A Closed project must be reopened before its tasks change.
- Projects move through Active, Completed and Closed in order.
- A milestone's responsible person must be on the project team. Removing that person is refused until the milestone is reassigned. Fix 1 makes the reason visible.
- A delivery cannot be delivered while required steps are open.
- Client notices need a client-visible task for that client.
- Only the Super Admin changes roles and Project Manager seats.
- An older copy of a record cannot overwrite a newer one.

## Live evidence

**Refused saves since 20 December:** five, all a Project Manager saving deliveries with a month, 22 December 10:50 to 10:52 UTC. They came before `20261223100000_month_price_terms` went live. None since.

**The five FORBIDDEN refusals on 16 December, about 03:03 UTC** (`comment,notification,task`, Project Manager). They match deleting a task that held another person's comment. That was fixed live on 22 December by `20261222100000` and is covered by `task_delete_with_comments.test.sql`. The match is strong but circumstantial, because the log does not store the action.

**"Permission denied" batches.** These are the anonymous-access check in `scripts/verify-supabase.mjs`, working as intended. All come from a Node client, not a browser.

**"Column does not exist" errors.** These came from hand-written diagnostic queries through the Supabase connector, some of them made during this review. The app did not cause them.

**The 503 on `/auth/v1/user`, 23 December 06:00 UTC.** One browser request. No matching database, auth or edge error was found, so the cause is unknown. It did not repeat.

**Records checked**

| Check | Result |
|---|---|
| Project seats that today's rules would refuse | 0 in 70 projects |
| Ready or Delivered deliveries that would fail their next save | 0 |
| Pricing snapshot totals (subtotal, discount, tax) | All 278 agree |
| Snapshots whose plan or month is gone | 3, harmless leftovers |
| Completed task pointing to a delivery that does not list it | 1 |
| Hidden delivery listing a deleted task | 1 |

Unit price times quantity was not compared with each subtotal.

**Speed, last 24 hours**

| Request | Typical | Slowest 5% | Slowest |
|---|---|---|---|
| Record list | 82 ms | 1.0 s | 3.3 s |
| Task workflow details | 1.1 s | 2.5 s | 2.8 s |
| Notifications | 232 ms | 1.0 s | 3.0 s |
| Ordinary save | 296 ms | 0.8 s | 2.5 s |
| Service save | 156 ms | 0.5 s | 0.8 s |

Signed-in requests are cut off at 8 seconds. Nothing was cut off in the last 24 hours. Older statistics show requests close to that limit, but they include the time before the December speed work. Task workflow details is the one still worth improving.

No storage or edge function errors were logged in the same period.

## Supabase advisor warnings

- **Leaked password protection is off.** This is a dashboard setting under Authentication. It needs the owner.
- **35 `SECURITY DEFINER` functions callable by signed-in users.** None can be called without signing in. A text check found an identity check inside most of them. The ones without were read by hand, and each hands over to a function that checks the caller. `aitask_set_deliverable_status` and `aitask_set_service_cycle_status` look the record up first, so a signed-in person who already knows an exact ID could learn that it exists. No content is returned.
- **Two read policies on `aitask_entities`.** Both are needed. The second covers only payment records for internal price readers. This is a small speed cost, not a safety problem.

## Left alone, and why

| Item | Why |
|---|---|
| App and database disagree on some HOD and PM review actions | Business decisions. Listed in the separate system deep dive. |
| New refusal messages have no Chinese text | The old generic message had none either, and the app is close to its startup size limit. |
| Sending the same new record twice in two different commands gives a conflict | By reading. Resending the same command is safe, which is the normal retry. |
| A large change is saved in groups, so a later group can fail after an earlier one is stored | By reading. The app reports it, and one command cannot hold more than 500 records. |
| Leftover rows listed above | Harmless. A cleanup would be a live data change and needs approval. |

## Before release

1. Approve or reject fix 4.
2. Apply `20261224100000_hod_edit_after_reassign`, then `20261225100000_save_refusal_fixes`. The release manifest `aitask_release_manifest_20261225_save_refusal_fixes_production.json` lists both as pending.
3. The app change (fix 5) works with or without the migration.
