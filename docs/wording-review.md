# Wording review

Date: 23 December 2026. Status: **part done**. The work stopped early at a usage limit.

## Fixed

- **Refused saves gave the wrong reason.** The app always said "not allowed for your account". It now says that only for permission refusals. Otherwise it shows the rule that refused the save, or says the record is gone, or says the change did not pass a check.
- **Refused saves were logged as a connection banner.** They are now logged only as a refused save.
- **Half-translated or untranslated Chinese** in 31 labels and errors, for example "选择 at least one project for this member." `src/lib/wordingCoverage.test.ts` covers these exact strings, not new ones.

## Still to do

1. **Database messages without Chinese.** The scan flagged 366 of 458 messages. Many are migration-only checks that users never see; roughly 230 looked reachable, by estimate. Some are also too technical in English, such as "Malformed command operations." New Chinese must go in a file loaded with the pages, because the startup bundle is near its limit.
2. **English seen on Chinese pages**
   - Holiday names in Calendar: translations exist but are not used.
   - Approvals tabs: Registrations, Members, Roles, History.
   - Company form: Branding, Low, Urgent, and "9 open tasks".
   - Settings > Workspace: the diagnostics rows.
   - "2 deliverables have no tasks yet."
   - "2 tasks wait on earlier steps you cannot see."
   - Chart legend labels read by screen readers.
3. **Notifications without a Chinese version:** client brief updated, brief or execution details updated, approval recorded for a client, waiting for your review, date extension asked, accepted or declined, mentions, deactivation request. Dates inside Chinese notifications stay in English form (05 Dec 2026).
4. **Cause of half translation:** `translatePattern` in `src/lib/i18n.ts` swaps single words ("Completed", "May") inside unknown sentences, and loose patterns such as `Select (.+)` catch fixed labels. The older tests accept any changed text, so they miss this. Remove the word swap and add a general check.
5. **Mixed terms in Chinese:** 你 and 您; HOD and 部门主管; 账户 and 账号; 周期 and 月份 for a service month.
6. **Not checked:** English pages, phone width, the sign-in and feedback pages, Supabase password errors, exports, and browser tests. The Chinese desktop pass did not reach every page for every role.

## Needs a database migration

- `aitask_execute_command_legacy` answers most broken rules with "The command contains invalid data.", so the app cannot show the real reason for ordinary saves.

## Glossary (as used now)

| English | Chinese |
|---|---|
| Client | 客户 |
| Company | 公司 |
| Service plan | 方案 |
| Package | 配套 |
| Month | 月份 |
| Deliverable | 交付物 |
| Delivery tracker | 交付跟踪 |
| Internal review | 审核 |
| Client review | 审阅 |
| Approvals | 审批 |
| Revision | 修订 |
| Workspace | 工作区 |
| Project Manager | 项目经理 |
| Staff | 员工 |

## Needs your decision

- In Chinese, should HOD be shown as "HOD" or "部门主管"? Both are used today.
