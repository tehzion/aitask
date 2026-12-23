# AiTask system deep dive: keeping features stable for the long term

Date: 23 December 2026. Code read: branch `fix/save-refusals` at `3edde02`.
Nothing in the app was changed for this report. Production was not queried or changed.

## Progress since this report (24 December 2026)

The report below describes the system before these changes.

| Roadmap step | Where it stands |
|---|---|
| 1. Real refusal reason | Live (pull request 118) |
| 2. Readable database rules | Built (pull request 120) |
| 3. Faster checks | Built (pull request 119) |
| 4. Shared rule examples | Built: `supabase/tests/shared/task_rules.json`. The app and the database must both agree with it. Nine known differences are listed there and need a decision |
| 5. Company identity | Duplicate names are refused (pull request 120). Client logins now store their company's id and follow a rename (`20261228100000`). Reading is still by name |
| 6. Saved copy after a save | Built in the app only: saved rows are read back, and the screen refreshes when the database stored something else |
| 7. Chinese on demand | Built: startup is 251.2 KiB, from 296.9 |
| 8. Split the store | 8a built as a test (`src/test/importRules.test.ts`). Catalogue and plan actions moved out of `src/store/index.ts`; the rest is still to do |
| Event log details | Built (`20261227100000`), with a 90-day clean-up |
| Real-database browser tests in CI | Built: `scripts/verify-localdb-ui.mjs`, the last step of the rollout check. The 11 tests had gone stale because nothing ran them; their dates now follow the current month |

One more fault was found on the way and is fixed by step 5: when a Project Manager renamed a company, its client login kept the old name and was locked out of the portal.

## One-page summary

**The app is in working order.** All 1,456 unit tests passed, the production build passed, and all 203 database updates replayed cleanly on an empty test database. The problem is that some parts are hard to change safely.

**What causes most of the trouble**

1. **The same rules are written twice**, once in the app and once in the database. When the two disagree, someone sees a button that is then refused, or loses a button they should have. I ran 400 made-up tasks past 10 made-up people on both sides and found real disagreements, mostly about HODs.
2. **The database often hides why it refused a save.** For tasks, projects, companies and comments, almost every broken rule comes back as "The command contains invalid data." The new refusal codes cannot tell those rules apart.
3. **One file does too much.** `src/store/index.ts` is 8,035 lines and was part of about 4 in 10 fixes. It is still growing.
4. **Nobody can open a file and read the current database rules.** 49 of the 234 live database functions exist only as the result of a chain of text edits. They include the main permission and assignment rules.
5. **Companies are partly matched by name.** If two companies share a name, the client's portal refuses to open. Two project managers can create this situation today without a warning.
6. **Checks before a release take about 32 minutes**, and 27 of those are one group of browser tests running in a single line.

**What I suggest, in order**

| Step | What it gives you | Size | Risk |
|---|---|---|---|
| 1. Return the real refusal reason | Future refused saves can be traced in minutes | Small | Low |
| 2. Keep a readable copy of the current database rules | Safer database changes | Small | Very low |
| 3. Split the browser checks | Release checks of roughly 10 to 12 minutes, not 32 | Small | Low |
| 4. One shared list of rule examples, then fix the differences | Fewer buttons that lie | Medium | Low to medium |
| 5. Stop same-name companies locking out clients | Removes a full lock-out | Small, then medium | Low, then medium |
| 6. Give the app the saved copy after each save | Fewer refusals caused by old copies | Medium | Medium |
| 7. Load Chinese text only when needed | Room to grow under the size limit | Small to medium | Low |
| 8. Split the big file, one area at a time | Changes stop affecting unrelated areas | Large, in small releases | Low each, medium for the last |

**My recommendation is to start with step 1.** It is small, it changes no rule, and it makes every later problem easier to diagnose. Steps 2 and 3 can run beside it.

Each step can be released and undone on its own. Nothing here needs a rewrite.

---

## How to read this report

- **Confirmed** means I ran it or read the exact code path. **By reading** means the code says so but I did not run it. **Estimate** means a calculated guess.
- Impact and likelihood are for the people using the app. Effort: S is about one small change, M is a few, L is many small releases.
- Line numbers are for commit `3edde02`.

### Findings, rated

| # | Finding | Impact | Likelihood | Effort | Evidence |
|---|---|---|---|---|---|
| F1 | Ordinary saves hide which rule refused them | High | High | S | Confirmed |
| F2 | App and database rules disagree for HODs and some PMs | Medium to high | Medium | M | Confirmed on test data |
| F3 | Two companies with one name lock out the client portal | High | Low | S to M | Confirmed on test data |
| F4 | App keeps its own copy after a save, without the server's changes | Medium | High | M | By reading; matches the past `assignedAt` bug |
| F5 | 49 live database functions have no readable source | Medium | High | S | Confirmed |
| F6 | Store file is involved in about 43% of fixes | Medium | High | L | Confirmed, fix count is approximate |
| F7 | Browser checks take 27 of 32 minutes | Medium (slower fixes) | Certain | S | Confirmed |
| F8 | Browser tests against a real database exist but do not run in CI | Medium to high | Medium | S to M | Confirmed |
| F9 | One permanently refused save blocks further editing until refresh | Medium | Low to medium | M | By reading |
| F10 | Startup size is 296.9 of 300 KiB | Low now, blocks new work | High | S to M | Confirmed |
| F11 | Event log lacks app version and action name | Medium | High | S | Confirmed |

---

## 1. Module boundaries

### What is there

310 source files that are not tests, about 63,900 lines. The largest:

| File | Lines |
|---|---|
| `src/store/index.ts` | 8,035 |
| `src/lib/secureWorkspace.ts` | 2,571 |
| `src/pages/Approvals.tsx` | 2,534 |
| `src/lib/i18n.ts` | 2,237 |
| `src/lib/pageCopy.ts` | 2,117 |
| `src/pages/Calendar.tsx` | 1,706 |
| `src/pages/Clients.tsx` | 1,529 |

- `docs/ARCHITECTURE.md:87` records the store at about 6,760 lines. It has grown by roughly 1,300 since.
- The store object has 104 actions. The biggest are `updateTask` (`src/store/index.ts:3627`, 372 lines) and `retryMutation` (`:2131`, 264 lines).
- Only one area is a real module: `src/modules/notifications`.
- There are no loops of ordinary runtime imports. If type-only and on-demand imports are counted, 14 files form one loop around the store and `secureWorkspace.ts`.
- Six imports in `src/lib` point upward into the store or its toasts, for example `secureWorkspace.ts`, `taskOutputUpload.ts` and `taskStatusFeedback.ts`. No lint rule prevents this.

### Where fixes land

From 637 commits, 21 May to 23 December 2026. I counted 213 as fixes by words in the message, so treat these as approximate.

| File or folder | Commits | Fixes |
|---|---|---|
| `src/store/index.ts` | 205 | 92 |
| `supabase/migrations` | 164 | 69 |
| `src/lib/i18n.ts` | 153 | 68 |
| `src/lib/secureWorkspace.ts` | 84 | 45 |
| `src/lib/access.ts` | 76 | 28 |

The store changes together with migrations (82 commits) and with `access.ts` (52, or 68% of all changes to `access.ts`). A rule change therefore usually touches three places.

### Target shape

Keep one Zustand store, so screens do not have to change. Move the logic out of it.

| Module | Owns | Public interface |
|---|---|---|
| `modules/plans` | catalogue, plans, months, payments | pure edit functions plus a store slice |
| `modules/companies` | companies, contacts, rename | same |
| `modules/projects` | projects, project members | same |
| `modules/members` | members, roles, permissions | same |
| `modules/tasks` | tasks, workflow, reviews | same |
| `modules/sync` | save, pull, retry, conflicts, realtime | `save`, `pull`, `retry`, `discard`, `status` |
| `modules/access` | every "can this person do X" answer | functions only, no store import |

Two patterns already in the repo work and should be copied: pure functions in `src/lib/planEdits.ts` called by thin store actions, and `src/store/taskReviewActions.ts`.

**Order:** plans, companies, projects, members, tasks, and sync last. Plans go first because the pure functions already exist. Sync goes last because about 12 module-level flags control it (`src/store/index.ts:602`, `:659-671`, `:775`) and it has the most ways to go wrong.

---

## 2. Rules written in two places

### What I ran

I sent 400 generated tasks and 10 members through the app's rules and the database's rules, 27,561 answers in total. I removed differences caused by my own test data. The current shared test covers 5 members and 6 tasks, for viewing only, and its data is copied by hand into two files (`supabase/tests/database/visibility_parity.test.sql:6-8`).

### Real differences

| Case | App | Database | What a person sees |
|---|---|---|---|
| HOD is named on the task but is not in the project's HOD list | May approve, return or revise | Refuses | A button that fails. Partly hidden in live use, because the app prefers the server's `reviewAccess` when it has it |
| HOD does their own task and review is set to "none" | Cannot complete it or send it for review | HOD may complete it | A dead end. Only the super admin can finish it. Rare, because "none" must be chosen |
| PM is assigned a task in another PM's project | Cannot complete, reopen or revise | Allowed | A missing button |
| HOD holds a task in a project but is not in its HOD list | Hides the project | Shows it | A task whose project cannot be opened |
| Stored role is missing a newer permission | Treated as off | Falls back to the default | Can differ each time a permission is added |

In a closed project, the app hides edit and delete, while the database's `can_edit` and `can_delete` helpers say yes. A separate trigger guards both: a delete in a closed project is refused too (confirmed later with the shared examples).

The first two cases trace to `src/lib/access.ts:695` and `src/lib/taskWorkflowAccess.ts:161` on the app side, and `aitask_guard_task_stage_progress` on the database side.

### Lists kept by hand on both sides (by reading)

- Default permissions for each role, and permissions an HOD can never have.
- Task fields an HOD may not change: `src/store/index.ts:273` and `aitask_hod_task_execution_patch_is_valid`.
- Status changes, reviewer choice, and assignment checks (308 lines in the database).
- Progress percentages: `src/lib/taskProgress.ts:4` and the stage trigger.
- Delete rules and company matching.

### How to keep them in step

One JSON file of cases (person, record, action, expected answer). The unit tests and the database tests both read it. A rule change then means changing the case first, and either side fails if it was forgotten. I advise against generating one side from the other: it is a bigger job and harder to debug.

**You need to decide the right answer for each row above before it is fixed.** They are business rules, not coding choices.

---

## 3. Database upkeep

### Confirmed on a fresh local database

- 203 migration files, 33,256 lines. They replay cleanly in about 25 seconds.
- The result has 234 functions, 62 of them trigger functions. One table, `public.aitask_entities`, carries 51 triggers.
- 57 migrations change a function by finding and replacing text inside its live definition. 56 stop with an error if the text is not found. `20260919065609_project_manager_hod_role_model.sql` does not.
- **49 of the 234 live functions (21%) have text that appears in no file.** They include `aitask_task_assignment_is_valid`, `aitask_can_mutate_entity`, `aitask_has_permission`, `aitask_guard_task_workflow` and `aitask_can_view_task`.
- `aitask_can_mutate_entity` has been fully rewritten 17 times and text-patched 8 more.
- `supabase/schema.sql` and `supabase/secure-auth-schema.sql` are old. They do not show the current state, and the README setup steps that use them are out of date.

### Why it matters

The next author has to rebuild the current rule in their head from many files. A full rewrite based on an old copy would silently drop later patches. The release check that compares production with the repository (`scripts/verify-release-db-alignment.mjs`) compares migration names only, so it would not notice a function that differs.

### Safer method

1. Generate one file per function into `supabase/current/functions/`. CI rebuilds the database and fails if the files are out of date. Reviews then show a normal before-and-after.
2. New migrations contain the whole function, copied from that folder. CI refuses new text patches. Old migrations stay as they are.
3. Later, with your approval, run the existing `schema_fingerprint.sql` against production (read-only) to prove it matches.

---

## 4. Save, sync and offline

### How it works today

- An edit shows at once, then the app compares the whole workspace with its last known copy and sends the differences (`buildOperations`, `src/lib/secureWorkspace.ts:1006`).
- Each row has a version, and the whole workspace has one too. If only the workspace version moved, the app resends by itself.
- A dropped connection is retried twice (`secureWorkspace.ts:1514`), then again after 1, 3, 6, 10, 15 and 30 seconds, continuing at 30.
- Each save has an id, so a resend is not applied twice.
- A refresh never overwrites an edit made while it was loading (`src/store/index.ts:1960`).

This is a sound design. I found no path that silently overwrites another person's saved work.

### What can still go wrong

| Problem | Cause | Smallest fix |
|---|---|---|
| Next save refused because the app's copy is old | After a save the server returns only id, version and time. The app then records what it **sent** as the saved copy (`secureWorkspace.ts:1314-1336`), missing values the server filled in, such as `assignedAt` and `workHistory` | Return the saved rows and apply them |
| Part of a change is skipped without being named | Rows the person cannot write are left out (`skipRow`, `src/store/index.ts:1727`, `:2296`). The follow-up check covers intended company and project changes only | Extend that check to tasks and plan records |
| One refused save blocks all editing until refresh | Permanent refusals set `refresh_required` (`src/store/index.ts:2320`) | Put back only the refused record |
| A form closes, then the save is refused later | Edits made during a resend are queued and reported as accepted (`queuedEditReportedAsSaved`). Only a short message appears | Keep the draft and link to it from the message |
| Tidying data can become a save | The comparison covers everything, so a change in `normalizeWorkspaceState` (`:1164`) can look like an edit | Test: load, tidy, compare, expect no changes |
| Some errors are classified by their English wording | `secureWorkspace.ts:155` matches words such as "permission" and "forbidden" | Return a code from the database |

The first row is the structural cause behind the old `assignedAt` refusals. The normal refresh, about every 15 seconds, hides it most of the time.

---

## 5. Tests and CI

### Time

From the last 60 runs: 33 passed and 27 failed.

| Part of `verify` | Median |
|---|---|
| Browser smoke test | 27.4 min |
| Unit tests | 26 s |
| Four separate builds of the app (build, bundle, PWA check, PWA test) | about 2.4 min |
| **Whole job** | **31.8 min** (longest 37.4) |

The `database` job takes 4.2 minutes and runs beside it.

- The browser suite is one line of work: 2 workers and no parallel tests inside a file (`playwright.config.ts:9-13`).
- In the latest successful run it was 550 tests in 95 files, 45.5 minutes of test time. Three files hold 21% of it: `responsive-audit` (4.4 min), `tutorial-guides-exhaustive` (2.9) and `ui-message-audit` (2.5).
- Splitting those timings over 4 machines gives about 6 minutes each, plus set-up. **Estimate:** 10 to 12 minutes in total.
- Older runs are not cancelled when a newer commit arrives. There is no `concurrency` setting in `.github/workflows/ci.yml`.
- Failed steps in those runs: database 13, browser 9, dependency audit 2.
- CI retries a failed browser test twice and still passes. One of four successful runs I opened had a flaky test. Nobody is told.

### Not covered

- **CI does not run the browser tests that save to a real database.** 11 good ones exist in `e2e/localdb/localdb.spec.ts`, covering lost replies, a 20-second outage, going offline, and PM and Staff saves. The normal suite skips that folder (`playwright.config.ts:8`), so they run only when someone starts them by hand. The normal suite uses local mode (`:31`), which has none of the 51 triggers. A signed-in staging check runs only in the release workflow (`.github/workflows/release.yml:219`). The recent refused saves are the kind of fault this gap lets through.
- App and database agreement on edit, approve, return, delete and assign.
- I found no real-database browser test for two people changing the same record, or for HOD and client saves. Unit tests cover the conflict logic.

### Proposal

1. Split the browser suite into 4 jobs. Keep a final job named `verify`, so the merge rule does not change. Every test still runs.
2. Build once and share the result.
3. Cancel outdated runs on pull requests, never on `master`.
4. List tests that passed only on retry in the run summary.
5. Run the existing `e2e/localdb` tests in CI against a throwaway database, then add HOD and client saves. They delete workspace data and use a fixed local port, so the CI database must be separate and disposable.

---

## 6. Company identity

- A client's login is linked to a company by **name** (`aitask_members.client_name`). Members have no company id.
- The app compares company names in 35 places across 15 files, 16 of them in `src/lib/access.ts` (for example `:520-544` and `:606-628`).
- 31 database functions use the name key. 15 of them never look at an id, including `aitask_can_edit_client` and `aitask_can_view_project`.

**Confirmed on the test database:**

- With two companies of the same name, the client portal stops with "Client workspace mapping is unavailable." With one, it opens normally. The client is locked out, but does not see the other company's data.
- A second PM was allowed to create a company with a name already in use. The app warns only about companies that PM can see.

**By reading:** renaming works by name (`src/store/index.ts:4874`). It would change every same-named company the person has loaded, with their tasks.

### Proposal

- **5a, small:** the database refuses a new company or rename that repeats an existing name, with a clear message. First count existing duplicates in production. That is a read-only query and needs your approval. If you want to allow duplicate names, skip this and go to 5b.
- **5b, medium, in stages:** add a company id to members, fill it in where there is exactly one match, read the id first and the name second, then remove name matching one function at a time.

---

## 7. Startup size

296.9 KiB of a 300 KiB limit. That leaves about 3 KiB, so an ordinary feature can fail the check.

| Startup file | KiB, compressed |
|---|---|
| Workspace code | 161.1 |
| React and router | 74.1 |
| Supabase | 55.6 |
| Entry | 6.1 |

Inside the workspace file, measured before final shrinking: the store is about 59, the **Chinese dictionary in `src/lib/i18n.ts` about 42**, `secureWorkspace.ts` 18 and `tailwind-merge` 16.

- **Best candidate:** the dictionary. Everyone downloads it, including people using English. `registerUiTranslations` at the end of that file already lets text arrive later. **Estimate:** 25 to 40 KiB saved.
- It must be loaded before the first Chinese screen, and stay available offline, or people will see a flash of English.
- **Next:** admin-only and plan-only store actions, which become easy to separate after step 8.
- I do not recommend raising the limit first.

---

## 8. What the logs can tell you

### Refusal codes

On the ordinary save path, the database catches the broken rule and returns fixed text (`supabase/migrations/20260922120000_idempotent_entity_insert.sql:283`). Every such refusal therefore gets the same code, `7bf80a9f`. Permission refusals share `915a0ea2`. **The code cannot name the rule for these saves.** Service plan saves were corrected in `20261116081813_service_command_reports_guard_message.sql`, and the same change is needed here.

### Event log (`src/lib/clientTelemetry.ts`)

- **Tells you:** role, member, failure type, kinds of record involved, and recovery time.
- **Cannot tell you:** which app version, which action, or whether several failures are one save being retried. Each automatic retry adds another failure, so counts look worse than reality.
- It works only when `VITE_AITASK_CLIENT_TELEMETRY` is on. I did not check the live setting.
- I found no clean-up job for this table. Crash reports are deleted after 90 days.

### Crash reports (`src/lib/errorReporting.ts`)

- **Tell you:** message, page, app version, browser and stack. The super admin can read them in Settings.
- **Cannot tell you:** the original file and line, because source maps are off (`vite.config.ts:100`), or what the person had just done.
- At most 10 are sent per page load, and only when signed in.

### Proposal

Add app version, action name and a random save id to each event, and count a save once. Keep private source maps as a build file, not on the public site. None of this needs names, titles or messages.

---

## Roadmap

`src/pages/Reports.tsx`, `src/pages/Settings.tsx`, `src/components/ui.tsx` and the shared styles are being changed on `feat/client-links-current` and `feat/ui-tabs-and-colour`. No step below needs to edit them.

### Step 1. Return the real refusal reason

- **Scope:** one migration for `aitask_execute_command_legacy`, copying the service-plan fix. Return the rule's own message, and keep the fixed text for internal database errors. Add database tests, and Chinese text for messages people will now see.
- **Risk:** low. No rule changes. A technical message could reach a person if the filter is too loose.
- **Check:** break five known rules and expect five different codes that `scripts/find-refusal.mjs` can find.
- **Undo:** a migration that restores the previous function.

### Step 2. Readable copy of the current database rules

- **Scope:** a script, the generated folder, a CI check, and a ban on new text patches. Correct the README setup steps.
- **Risk:** very low. Nothing in production changes.
- **Check:** change a function without updating the folder; CI must fail.
- **Undo:** remove the check and the folder.

### Step 3. Faster checks

- **Scope:** `.github/workflows/ci.yml` and the Playwright settings. Split into 4, build once, cancel outdated runs, report retried tests.
- **Risk:** low. The final job must fail if any part fails or is skipped.
- **Check:** the number of tests run is the same before and after, and one deliberately failing test blocks the merge.
- **Undo:** revert one commit.

### Step 4. Shared rule examples

- **4a:** the shared case file and both readers, covering today's agreed behaviour. No user-visible change.
- **4b onward:** fix one difference per release, after you choose the right answer. Start with the HOD dead end.
- **Risk:** 4a low; 4b medium, because it changes who can do what.
- **Check:** both test suites read the same file. Try each fix as that role.
- **Undo:** each fix is its own release.

### Step 5. Company identity

- **5a** then **5b**, as in section 6.
- **Risk:** 5a low; 5b medium. The name stays as a fallback until the last stage.
- **Check:** two same-named companies on a test database: no lock-out and no shared data.
- **Undo:** 5a, drop the check. 5b, go back to reading the name; the added id does no harm.

### Step 6. Use the saved copy after a save

- **Scope:** the save reply includes the stored rows the person may see. The app applies them unless the person has edited that row since. Add the "load, tidy, expect no changes" test.
- **Risk:** medium. This is the save path.
- **Check:** assign, start, submit and return the same task without a refresh, for each role, against a real local database.
- **Undo:** the app ignores the extra data. Older app versions already do.

### Step 7. Chinese text on demand

- **Scope:** move the dictionary to its own file, load it when Chinese is chosen, and keep it available offline.
- **Risk:** low. The danger is a flash of English.
- **Check:** size report, the existing Chinese tests, and offline start in Chinese.
- **Undo:** revert one commit.

### Step 8. Split the store

- **8a:** a lint rule that blocks new upward imports and import loops.
- **8b to 8f:** plans, companies, projects, members, tasks. One area per release, moved without changing behaviour.
- **8g:** sync, only after step 6 and the real-database browser run exist.
- **Risk:** low for each move, medium for tasks, highest for sync.
- **Check:** the same tests pass unchanged. If a test must change, the move was not clean.
- **Undo:** revert that one move.

### Small extras for any quiet week

- App version, action and save id in the event log (section 8).
- Run the existing real-database browser tests in CI (section 5). Do this before steps 6 and 8g.
- Put back only the refused record, not the whole page (section 4).

---

## What was checked, and what was not

**Run locally:** the unit tests, the production build, the bundle check, a replay of every migration, the rule comparison, the live-function comparison, and the same-name company test. CI times come from GitHub's records.

**Not run:** the browser suite, the full database test suite and lint. They were read, not repeated.

**Not checked:** anything in production. That includes how many duplicate company names exist, whether the event log is on, and whether production's functions match the repository.

**Limits:** the rule comparison used generated records, so its counts show that differences exist, not how often people meet them.
