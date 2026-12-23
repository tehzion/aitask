# Wording review

Date: 23 December 2026. Branch `fix/wording-review`. No layout, business rule, stored value or database migration was changed.

## Why the misses happened

1. **Half-translated sentences.** When a sentence had no Chinese, the app swapped single known words inside it ("Completed", "May"), which gave a mix of both languages. That swap is gone. An unknown sentence now stays whole.
2. **Sentences with a number or name never matched.** The app filled in the value first and looked for the Chinese second. It now looks up the sentence first.
3. **Database messages had no Chinese.** They were shown as the database wrote them.
4. **The old checks accepted any changed text,** so a half-translated result passed.

## Fixed

- **Database and account-service messages** that people can meet now have plain English and full Chinese (`src/lib/serverMessageCopy.ts`).
- **Refused saves** give the real reason, and are no longer shown as a connection problem.
- **HOD is 部门主管** in every Chinese label, notification, guide and error. English stays "HOD".
- **Notifications** all have Chinese titles, messages, status names and dates.
- **Pages:** holiday names, Approvals tabs and roles, company form, service names, task and plan statuses, Settings diagnostics, chart names, roles and departments in the top bar and Settings.
- **One name for each thing:** "month" replaces "cycle", and Help uses the same status names as the buttons.
- **Exports:** the due-work file shows departments in the reader's language.

## Checks that now catch this

`src/lib/wordingRules.test.ts` fails when:

- a sentence, notification or error shown in the app has no full Chinese;
- a new database or account-service refusal has no Chinese;
- a status, role, priority, service or department is shown as its stored English value;
- a Chinese sentence uses a retired term, such as 你, 账户 or HOD.

## Left in English on purpose

- Names people typed (companies, projects, tasks) and product names such as Facebook, PDF and CSV.
- The feedback results page and its export: an internal page for reviewers.
- The Settings backup and diagnostics files: they are read by the app or by support.
- "SEO", which has no common Chinese name.

## Needs a database migration

- `aitask_execute_command_legacy` answers most broken rules with "The command contains invalid data.", so the app cannot show the real reason for ordinary saves. The unmerged branch `fix/database-refusals` already has a migration for this.

## Glossary

| English | Chinese | Notes |
|---|---|---|
| HOD | 部门主管 | |
| Project Manager | 项目经理 | |
| Staff | 员工 | |
| Client | 客户 | |
| Company | 公司 | |
| Account (sign-in) | 账号 | not 账户 |
| Service plan | 方案 | |
| Package | 配套 | |
| Month | 月份 | not "cycle" or 周期 |
| Deliverable | 交付物 | |
| Internal review | 审核 | |
| Waiting for review | 待审核 | |
| Client review | 审阅 | |
| Approvals | 审批 | |
| Revision | 修订 | |
| Draft | 草稿 | not 草案 |
| Workspace | 工作区 | |
| You | 您 | not 你 |

## Needs your decision

1. The menu says "Inbox" (收件箱) but the page is titled "Notifications" (通知). Suggested: "Inbox" for both.
2. For Project Managers and Staff the menu says "All work", and the Project Manager's page is titled "Tasks". Suggested: "All work" for both.

## Tested

- Unit tests, types, lint, the strict translation check and the startup size limit pass.
- Browser tests: everything in `e2e/*.spec.ts` ran except the installed-app (PWA) tests; the staging and local-database suites were not run. All pass except two that also fail on the original code:
  - `report-settings-tabs.spec.ts` "settings keep an unfinished form": the test waits on its own pop-up.
  - `calm-ui.spec.ts` "core operations screens": the saved Mac screenshots are out of date.
- Pages were viewed for all five roles: Chinese on desktop and phone, English on phone. Sign-in, password and feedback pages were viewed in both languages on phone.

## Left or not checked

- Chart legends are read to screen readers as "… legend icon". The chart library adds this English text.
- English desktop pages were covered by the browser tests, not looked through one by one.
- Exported files were checked in the code, not opened.
- Database refusals were matched from the migration files, not triggered on the live database.
- The Linux screenshots used by CI may need a refresh where wording changed.
