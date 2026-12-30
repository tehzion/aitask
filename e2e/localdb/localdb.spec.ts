import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { getBillingToday } from '../../src/lib/monthlyRecords';

const DB = `postgresql://postgres:postgres@127.0.0.1:${Number(process.env.AITASK_LOCALDB_DB_PORT || 54322)}/postgres`;
const sql = (query: string) => execFileSync('psql', [DB, '-Atc', query]).toString().trim();
const PASSWORD = 'LocalQa-2026!';

// local_reset.sql is written as if today were in November 2026. Every date in it
// moves by whole months so "this month" is always the real current month.
const SEED_MONTH = 2026 * 12 + 10;
const [thisYear, thisMonth] = getBillingToday().split('-').map(Number);
const monthsOn = thisYear * 12 + thisMonth - 1 - SEED_MONTH;
const seedDate = (date: string) => {
  const [year, month, day] = date.split('-').map(Number);
  const lastDay = (monthIndex: number) => new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const target = month - 1 + monthsOn;
  // The last day of a month stays the last day.
  const targetDay = day === lastDay(month - 1) ? lastDay(target) : Math.min(day, lastDay(target));
  return new Date(Date.UTC(year, target, targetDay)).toISOString().slice(0, 10);
};
const resetSql = readFileSync(new URL('./local_reset.sql', import.meta.url), 'utf8')
  .replace(/\b2026-\d{2}-\d{2}/g, seedDate);

// This resets the local QA workspace before each scenario. It must never run
// against a hosted database; DB above is intentionally fixed to loopback, and
// only its port can be chosen.
test.beforeEach(() => {
  if (process.env.AITASK_LOCALDB_ALLOW_RESET !== 'yes') throw new Error('Local QA reset deletes workspace entities; use a dedicated local stack and set AITASK_LOCALDB_ALLOW_RESET=yes.');
  execFileSync('psql', [DB, '-f', '-'], { input: resetSql, stdio: ['pipe', 'pipe', 'pipe'] });
});

// Makes the database itself refuse every save of one record type, until it is allowed again.
const allowSaves = () => sql('drop trigger if exists qa_refuse on public.aitask_entities; drop function if exists public.qa_refuse()');
const refuseSaves = (entityType: string) => sql(`
  create or replace function public.qa_refuse() returns trigger language plpgsql as $$ begin raise exception 'You do not have permission to make this change.' using errcode = '42501'; end $$;
  create trigger qa_refuse before insert or update on public.aitask_entities for each row when (new.entity_type = '${entityType}') execute function public.qa_refuse()`);
test.afterEach(() => { allowSaves(); });

const signIn = async (page: Page, who: string) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(`${who}@local.test`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(url => !/\/login$/.test(url.pathname));
  const notice = page.getByRole('button', { name: 'Happy working' });
  await notice.click({ timeout: 10_000 }).catch(() => undefined);
  await expect(notice).toHaveCount(0);
};

// Every save must land with no pending mutation, no error banner, no retry prompt.
const expectSettled = async (page: Page) => {
  await expect.poll(() => page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const b = useStore.getState().backend;
    return `${b.pendingMutations}|${b.hasLocalChanges}|${b.status}`;
  }), { timeout: 15_000 }).toMatch(/^0\|false\|/);
  await expect(page.getByRole('button', { name: /Retry save|Retry my changes|Restore saved data/ })).toHaveCount(0);
  await expect(page.getByText(/A change needs to be retried|Workspace connection needs attention|Your last change was not saved|Sync conflict needs review|Workspace update required/)).toHaveCount(0);
};

const timed = async <T>(label: string, run: () => Promise<T>) => {
  const start = Date.now();
  const value = await run();
  console.log(`[timing] ${label}: ${Date.now() - start} ms`);
  return value;
};

test('PM actions from the team feedback save to Supabase', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(`${message.text()} ${message.location().url}`); });
  // On a busy computer the containers' clocks can differ for a moment, so a request
  // sent right after sign-in is refused once and the app repeats it. Only that reply is ignored.
  const clockRefusals: string[] = [];
  page.on('response', async response => {
    if (response.status() === 401 && /JWT issued at future/.test(await response.text().catch(() => ''))) {
      clockRefusals.push(response.url());
      console.log('[info] refused once, sign-in newer than the database clock:', response.url());
    }
  });
  await signIn(page, 'pm');
  await page.goto('/clients/CL-qa');
  await expect(page.getByRole('tab', { name: 'Plan & delivery', exact: true })).toBeVisible();

  // F2: link an existing task.
  await timed('link a task', async () => {
    await page.getByRole('combobox', { name: 'Link a task: Social Posts 2' }).selectOption({ label: `Loose design task · ${seedDate('2026-11-20')}` });
    await expectSettled(page);
  });
  expect(sql(`select data->>'deliverableId' from aitask_entities where entity_id='TASK-qa-loose'`)).toBe('DEL-qa-nov-2');

  // F2: a new task from the project counts toward this month.
  await timed('create task counting toward', async () => {
    await page.evaluate(async () => {
      const { useStore } = await import('/src/store/index.ts');
      useStore.getState().openCreateTaskForProject({ projectId: 'PRJ-qa', clientId: 'CL-qa', clientName: 'QA Co' });
    });
    const dialog = page.getByRole('dialog', { name: /^Create task$/i });
    await dialog.getByLabel('Task Title').fill('Instagram posts for launch');
    await expect(dialog.getByLabel(/Counts toward/).locator('option:checked')).toHaveText('Social Posts 1');
    await dialog.getByLabel('Assign to Position/Department').selectOption('Designer');
    const clicked = Date.now();
    const log = (r: import('@playwright/test').Request) => { const t = r.timing(); if (/rpc|auth\/v1\/user/.test(r.url())) console.log('[net]', Date.now() - clicked, r.method(), r.url().replace(/^.*\/(rest|auth|functions)\//, '$1/').slice(0, 90), Math.round(t.responseEnd), 'ms'); };
    page.on('requestfinished', log); page.on('requestfailed', r => console.log('[net-failed]', Date.now() - clicked, r.url().slice(-80), r.failure()?.errorText));
    await dialog.getByRole('button', { name: 'Create & open task', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    console.log('[timing]   create: dialog closed after', Date.now() - clicked, 'ms');
    page.off('requestfinished', log);
    await expectSettled(page);
    console.log('[timing]   create: settled after', Date.now() - clicked, 'ms');
  });
  expect(sql(`select (data->>'deliverableId')||'|'||(data->>'serviceCycleId') from aitask_entities where entity_type='task' and data->>'title'='Instagram posts for launch'`)).toBe('DEL-qa-nov-1|SC-qa-nov');
  await expect(page.getByText(/Counts toward|Deliverable: /).first()).toBeVisible();
  await expect(page.getByText('Deliverable: Social Posts 1', { exact: false }).or(page.locator('div', { has: page.getByText('Counts toward', { exact: true }) }).last())).toContainText('Social Posts 1');
  await page.keyboard.press('Escape');

  // F6: correct a name, with the reason kept as an internal note.
  await page.goto('/clients/CL-qa');
  await timed('correct name', async () => {
    await page.getByRole('button', { name: 'Correct name: Social Posts 2' }).click();
    const form = page.getByRole('form', { name: 'Correct name: Social Posts 2' });
    await form.getByLabel('New name').fill('Reel 2');
    await form.getByLabel('Reason (required)').fill('Client asked for a reel');
    await form.getByRole('button', { name: 'Save correction' }).click();
    await expect(form).toHaveCount(0);
    await expectSettled(page);
  });
  expect(sql(`select data->>'title' from aitask_entities where entity_id='DEL-qa-nov-2'`)).toBe('Reel 2');
  // The note is a second save that starts once the new name is confirmed.
  await expect.poll(() => sql(`select (data->>'visibility')||'|'||(data->>'text') from aitask_entities where entity_type='cycle_comment'`)).toBe('internal|Name corrected from "Social Posts 2" to "Reel 2". Reason: Client asked for a reel');
  await expectSettled(page);

  // F3: cancel a never-published month and close a finished one.
  await expect(page.getByText('Never started', { exact: true })).toHaveCount(2);
  await timed('cancel month', async () => {
    await page.getByRole('button', { name: /^Cancel month: / }).first().click();
    await expectSettled(page);
  });
  await timed('publish late', async () => {
    await page.getByRole('button', { name: /^Start late: / }).first().click();
    await expectSettled(page);
  });
  await expect(page.getByText('Never started', { exact: true })).toHaveCount(0);
  console.log('[info] cycles', sql(`select string_agg(entity_id||'='||(data->>'status'), ',' order by entity_id) from aitask_entities where entity_type='service_cycle'`));
  expect(sql(`select count(*) from aitask_entities where entity_type='service_cycle' and data->>'status'='Cancelled'`)).toBe('1');
  expect(sql(`select count(*) from aitask_entities where entity_type='service_cycle' and data->>'status'='Draft'`)).toBe('0');

  // Reload: everything is still there from the server.
  await page.reload();
  await expect(page.getByText('Reel 2', { exact: true }).first()).toBeVisible();
  await expectSettled(page);
  // The rollout check starts its database without live updates.
  const unexpected = errors.filter(text => !/favicon|DevTools|\/realtime\/v1\/websocket/.test(text));
  clockRefusals.forEach(url => {
    const index = unexpected.findIndex(text => text.includes('401') && text.endsWith(url));
    if (index >= 0) unexpected.splice(index, 1);
  });
  expect(unexpected).toEqual([]);
});

test('an edit made while the page is still loading in the background is saved', async ({ page }) => {
  await signIn(page, 'pm');
  // Wait for the new page to begin, so a request of the last page is not counted.
  await page.goto('/clients/CL-qa', { waitUntil: 'commit' });
  // Every workspace load after the one that opens the page arrives late.
  let loads = 0;
  await page.route('**/rest/v1/aitask_members*', async route => {
    loads += 1;
    if (loads > 1) await new Promise(resolve => setTimeout(resolve, 3000));
    await route.continue().catch(() => undefined);
  });
  await page.getByRole('combobox', { name: 'Link a task: Social Posts 2' }).selectOption({ label: `Loose design task · ${seedDate('2026-11-20')}` });
  await expect.poll(() => sql(`select data->>'deliverableId' from aitask_entities where entity_id='TASK-qa-loose'`)).toBe('DEL-qa-nov-2');
  await expectSettled(page);
  await expect(page.getByRole('combobox', { name: 'Link a task: Social Posts 2' })).toHaveCount(0);
  expect(sql(`select data->'taskIds' ? 'TASK-qa-loose' from aitask_entities where entity_id='DEL-qa-nov-2'`)).toBe('t');
});

const notSaved = (page: Page) => page.getByRole('alert').filter({ hasText: /not saved|do not have permission|don't have permission/i }).first();
const correctName = async (page: Page) => {
  await page.getByRole('button', { name: 'Correct name: Social Posts 2' }).click();
  const form = page.getByRole('form', { name: /^Correct name: / });
  await form.getByLabel('New name').fill('Reel 2');
  await form.getByLabel('Reason (required)').fill('Client asked for a reel');
  await form.getByRole('button', { name: 'Save correction' }).click();
};

test('a task link or new name the database refuses is reported, not shown as saved', async ({ page }) => {
  await signIn(page, 'pm');
  await page.goto('/clients/CL-qa');
  const link = page.getByRole('combobox', { name: 'Link a task: Social Posts 2' });
  const loose = { label: `Loose design task · ${seedDate('2026-11-20')}` };
  refuseSaves('task');
  await link.selectOption(loose);
  await expect(notSaved(page)).toBeVisible();
  await expect(page.getByText('Changes saved', { exact: false })).toHaveCount(0);
  await expect(link).toBeVisible();
  expect(sql(`select coalesce(data->>'deliverableId','none') from aitask_entities where entity_id='TASK-qa-loose'`)).toBe('none');

  allowSaves();
  refuseSaves('deliverable');
  await page.reload();
  await correctName(page);
  await expect(notSaved(page)).toBeVisible();
  await expect(page.getByText('Changes saved', { exact: false })).toHaveCount(0);
  await expect(page.getByText('Social Posts 2', { exact: true }).first()).toBeVisible();
  expect(sql(`select data->>'title' from aitask_entities where entity_id='DEL-qa-nov-2'`)).toBe('Social Posts 2');
  expect(sql(`select count(*) from aitask_entities where entity_type='cycle_comment'`)).toBe('0');

  // Nothing stays stuck: the same link is accepted once the database allows it.
  allowSaves();
  await page.reload();
  await link.selectOption(loose);
  await expect.poll(() => sql(`select data->>'deliverableId' from aitask_entities where entity_id='TASK-qa-loose'`)).toBe('DEL-qa-nov-2');
  await expectSettled(page);
});

test('a refused reason note is reported although the new name is saved', async ({ page }) => {
  await signIn(page, 'pm');
  await page.goto('/clients/CL-qa');
  refuseSaves('cycle_comment');
  await correctName(page);
  await expect.poll(() => sql(`select data->>'title' from aitask_entities where entity_id='DEL-qa-nov-2'`)).toBe('Reel 2');
  await expect(page.getByRole('alert').filter({ hasText: 'the reason note was not saved' })).toContainText('Client asked for a reel');
  await expect(page.getByText(/reason note is still saving/)).toHaveCount(0);
  await expect(page.getByText('Reel 2', { exact: true }).first()).toBeVisible();
  expect(sql(`select count(*) from aitask_entities where entity_type='cycle_comment'`)).toBe('0');
});

test('a save whose response is lost is retried without duplicating it', async ({ page }) => {
  await signIn(page, 'pm');
  await page.goto('/clients/CL-qa');
  let dropped = 0;
  await page.route('**/rest/v1/rpc/aitask_execute_service_command', async route => {
    if (dropped === 0) {
      dropped += 1;
      await route.fetch(); // the server applies the change...
      await route.abort('connectionreset'); // ...but the browser never sees the answer
      return;
    }
    await route.continue();
  });
  await timed('correct name with lost response', async () => {
    await page.getByRole('button', { name: 'Correct name: Social Posts 1' }).click();
    const form = page.getByRole('form', { name: 'Correct name: Social Posts 1' });
    await form.getByLabel('New name').fill('Posts 1 (launch)');
    await form.getByLabel('Reason (required)').fill('Launch naming');
    await form.getByRole('button', { name: 'Save correction' }).click();
    await expect(form).toHaveCount(0, { timeout: 30_000 });
    await page.waitForTimeout(3000);
    console.log('[info] backend', JSON.stringify(await page.evaluate(async () => { const { useStore } = await import('/src/store/index.ts'); const b = useStore.getState().backend; return { p: b.pendingMutations, l: b.hasLocalChanges, s: b.status, e: (b as Record<string, unknown>).lastError, r: (b as Record<string, unknown>).pendingResolution }; })));
    console.log('[info] messages', JSON.stringify(await page.locator('[role=status],[role=alert]').allInnerTexts()));
    console.log('[info] receipts', sql(`select string_agg(command_type, ',' order by created_at) from aitask_command_receipts`));
    await expectSettled(page);
  });
  console.log('[info] messages', JSON.stringify(await page.locator('[role=status],[role=alert]').allInnerTexts()));
  console.log('[info] comments', sql(`select count(*) from aitask_entities where entity_type='cycle_comment'`), sql(`select string_agg(command_type, ',' order by created_at) from aitask_command_receipts`));
  expect(dropped).toBe(1);
  expect(sql(`select data->>'title' from aitask_entities where entity_id='DEL-qa-nov-1'`)).toBe('Posts 1 (launch)');
  // The note is a second save that starts once the new name is confirmed.
  await expect.poll(() => sql(`select count(*) from aitask_entities where entity_type='cycle_comment' and data->>'text' like '%Launch naming'`)).toBe('1');
  await expectSettled(page);
  expect(sql(`select count(*) from aitask_command_receipts where command_type='deliverable.manage'`)).not.toBe('0');
});

test('generic lost reply replays one command without applying the task twice', async ({ page }) => {
  await signIn(page, 'staff');
  await page.goto('/tasks');
  await expectSettled(page);
  const initialVersion = Number(sql(`select version from aitask_entities where entity_id='TASK-qa-loose'`));
  const commandIds: string[] = [];
  await page.route('**/rest/v1/rpc/aitask_execute_command', async route => {
    const payload = route.request().postDataJSON() as { p_command_id: string };
    commandIds.push(payload.p_command_id);
    if (commandIds.length === 1) { await route.fetch(); await route.abort('connectionreset'); return; }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Start work: Loose design task', exact: true }).click();
  await expect.poll(() => commandIds.length, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await expectSettled(page);
  expect(new Set(commandIds).size).toBe(1);
  expect(sql(`select data->>'status' from aitask_entities where entity_id='TASK-qa-loose'`)).toBe('In Progress');
  expect(Number(sql(`select version from aitask_entities where entity_id='TASK-qa-loose'`))).toBe(initialVersion + 1);
  expect(sql(`select count(*) from aitask_command_receipts where command_id='${commandIds[0]}'::uuid`)).toBe('1');
});

test('member department lost reply replays once without a second update', async ({ page }) => {
  await signIn(page, 'boss');
  await expect.poll(() => page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().users.some(user => user.id === 'qa-staff')), { timeout: 30_000 }).toBe(true);
  const before = Number(sql(`select version from aitask_members where id='qa-staff'`));
  const currentDepartments = sql(`select array_to_string(departments, ',') from aitask_members where id='qa-staff'`);
  const nextDepartments: ('Designer' | 'Video Editor')[] = currentDepartments.includes('Video Editor') ? ['Designer'] : ['Designer', 'Video Editor'];
  const ids: string[] = [];
  await page.route('**/rest/v1/rpc/aitask_update_member_departments', async route => {
    ids.push((route.request().postDataJSON() as { p_command_id: string }).p_command_id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); return; }
    await route.continue();
  });
  const first = await page.evaluate(async departments => {
    const { useStore } = await import('/src/store/index.ts');
    const { saveSecureMemberDepartments } = await import('/src/lib/secureWorkspace.ts');
    const member = useStore.getState().users.find(user => user.id === 'qa-staff')!;
    return saveSecureMemberDepartments(member, departments);
  }, nextDepartments);
  expect(first).toMatchObject({ ok: false, code: 'RETRY_REQUIRED' });
  const retry = await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { retryRetainedSecureMemberMutation } = await import('/src/lib/secureWorkspace.ts');
    return retryRetainedSecureMemberMutation(useStore.getState().users.find(user => user.id === 'qa-staff')!);
  });
  expect(retry).toMatchObject({ ok: true, replayed: true });
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);
  expect(Number(sql(`select version from aitask_members where id='qa-staff'`))).toBe(before + 1);
  expect(sql(`select count(*) from aitask_command_receipts where command_id='${ids[0]}'::uuid`)).toBe('1');
});

test('Staff can send work for review on a PM-review project', async ({ page }) => {
  await signIn(page, 'staff');
  await page.goto('/tasks?taskId=TASK-qa-loose');
  await expectSettled(page);
  await page.waitForTimeout(1500);
  for (const [label, status] of [['Start work', 'In Progress'], ['Send for review', 'Waiting Approval']] as const) {
    const button = page.getByRole('button', { name: label, exact: true }).first();
    await expect(button).toBeEnabled();
    const clicked = Date.now();
    if (label === 'Send for review') {
      await page.evaluate(async () => {
        const { useStore } = await import('/src/store/index.ts');
        const started = Date.now(); let last = '';
        const w = window as unknown as { __log: string[] }; w.__log = [];
        const unsub = useStore.subscribe(state => {
          const b = state.backend as unknown as Record<string, unknown>;
          const line = ['status', 'isSaving', 'isPulling', 'pendingMutations', 'hasLocalChanges', 'errorCode', 'error'].map(k => `${k}=${String(b[k])}`).join(' ');
          if (line !== last) { w.__log.push(`${Date.now() - started} ${line}`); last = line; }
        });
        setTimeout(unsub, 8000);
      });
    }
    await button.click();
    console.log(`[timing] staff ${label}: click returned after`, Date.now() - clicked, 'ms');
    await expect.poll(() => sql(`select data->>'status' from aitask_entities where entity_id='TASK-qa-loose'`), { timeout: 20_000, intervals: [50] }).toBe(status);
    console.log(`[timing] staff ${label}: in database after`, Date.now() - clicked, 'ms');
    await expectSettled(page);
    console.log(`[timing] staff ${label}: page settled after`, Date.now() - clicked, 'ms');
    if (label === 'Send for review') console.log('[state] ' + (await page.evaluate(() => (window as unknown as { __log: string[] }).__log.join(' || '))));
  }
});

test('timing: plain task create from the project', async ({ page }) => {
  await signIn(page, 'pm');
  await page.goto('/clients/CL-qa');
  await expect(page.getByRole('tab', { name: 'Plan & delivery', exact: true })).toBeVisible();
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.getState().openCreateTaskForProject({ projectId: 'PRJ-qa', clientId: 'CL-qa', clientName: 'QA Co' });
  });
  const dialog = page.getByRole('dialog', { name: /^Create task$/i });
  await dialog.getByLabel('Task Title').fill('Plain unlinked task');
  await dialog.getByLabel(/Counts toward/).selectOption('none');
  await dialog.getByLabel('Assign to Position/Department').selectOption('Designer');
  const clicked = Date.now();
  let reloads = 0;
  page.on('request', r => { if (r.url().includes('/auth/v1/user')) reloads += 1; });
  await dialog.getByRole('button', { name: 'Create & open task', exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 }).catch(async error => {
    // Say why the form stayed open; the screenshot is not kept by the check.
    console.log('[info] create form', JSON.stringify({
      messages: await page.locator('[role=status],[role=alert]').allInnerTexts(),
      buttons: await dialog.getByRole('button').allInnerTexts(),
      fields: await dialog.locator('input,select').evaluateAll(items => items.map(item => (item as HTMLInputElement).value)),
      backend: await page.evaluate(async () => { const { useStore } = await import('/src/store/index.ts'); const b = useStore.getState().backend; return [b.status, b.isSaving, b.isPulling, b.hasLocalChanges, b.pendingMutations, b.errorCode, b.error]; }),
      saved: sql(`select count(*) from aitask_entities where entity_type='task' and data->>'title'='Plain unlinked task'`),
    }));
    throw error;
  });
  console.log('[timing] plain create closed after', Date.now() - clicked, 'ms; auth/user calls', reloads);
});

test('a correction whose note fails to save can be finished', async ({ page }) => {
  await signIn(page, 'pm');
  await page.goto('/clients/CL-qa');
  let blockNotes = true;
  await page.route('**/rest/v1/rpc/aitask_execute_service_command', async route => {
    if (blockNotes && (route.request().postData() || '').includes('"cycle_comment.manage"')) return route.abort('internetdisconnected');
    return route.continue();
  });
  await page.getByRole('button', { name: 'Correct name: Social Posts 2' }).click();
  const form = page.getByRole('form', { name: 'Correct name: Social Posts 2' });
  await form.getByLabel('New name').fill('Reel 2');
  await form.getByLabel('Reason (required)').fill('Note retry check');
  await form.getByRole('button', { name: 'Save correction' }).click();
  await page.waitForTimeout(8000);
  const renamedForm = page.getByRole('form', { name: 'Correct name: Reel 2' });
  console.log('[info] form open', await renamedForm.count(), JSON.stringify(await renamedForm.getByRole('button').allInnerTexts()), 'title', sql(`select data->>'title' from aitask_entities where entity_id='DEL-qa-nov-2'`));
  console.log('[info] messages', JSON.stringify(await page.locator('[role=status],[role=alert]').allInnerTexts()));
  console.log('[info] buttons', JSON.stringify(await page.getByRole('button', { name: /retry|save|restore/i }).allInnerTexts()));
  console.log('[info] backend', JSON.stringify(await page.evaluate(async () => { const { useStore } = await import('/src/store/index.ts'); const b = useStore.getState().backend; return { p: b.pendingMutations, l: b.hasLocalChanges, s: b.status }; })));
  blockNotes = false;
  const t0 = Date.now();
  await expect.poll(() => sql(`select count(*) from aitask_entities where entity_type='cycle_comment' and data->>'text' like '%Note retry check'`), { timeout: 60_000 }).toBe('1');
  console.log('[info] note saved', Date.now() - t0, 'ms after the connection returned');
  await expect(renamedForm).toHaveCount(0, { timeout: 15_000 });
  console.log('[info] form closed', Date.now() - t0, 'ms after the connection returned');
  await expectSettled(page);
  console.log('[info] messages after', JSON.stringify(await page.locator('[role=status],[role=alert]').allInnerTexts()));
});

test('Staff act from the list on real Supabase (click reduction)', async ({ page }) => {
  await signIn(page, 'staff');
  await page.goto('/tasks');
  await expectSettled(page);
  for (const [label, status] of [['Start work', 'In Progress'], ['Send for review', 'Waiting Approval']] as const) {
    const button = page.getByRole('button', { name: `${label}: Loose design task`, exact: true });
    await expect(button).toBeVisible({ timeout: 15_000 });
    const clicked = Date.now();
    await button.click();
    await expect.poll(() => sql(`select data->>'status' from aitask_entities where entity_id='TASK-qa-loose'`), { timeout: 20_000, intervals: [50] }).toBe(status);
    console.log(`[timing] list ${label}: in database after`, Date.now() - clicked, 'ms');
    await expectSettled(page);
    console.log(`[timing] list ${label}: page settled after`, Date.now() - clicked, 'ms');
    await expect(page.getByRole('dialog', { name: 'Loose design task' })).toHaveCount(0);
  }
});

test('a save during a 20 s outage keeps retrying and never asks to retry', async ({ page }) => {
  await signIn(page, 'staff');
  await page.goto('/tasks');
  await expectSettled(page);
  let blocked = true;
  let aborted = 0;
  await page.route('**/rest/v1/rpc/aitask_execute_command', async route => {
    if (blocked) { aborted += 1; await route.abort('connectionreset'); return; }
    await route.continue();
  });
  const retry = page.getByRole('button', { name: /Retry my changes|Restore saved data/ });
  await page.getByRole('button', { name: 'Start work: Loose design task', exact: true }).click();
  const start = Date.now();
  while (Date.now() - start < 20_000) {
    await expect(retry).toHaveCount(0);
    await page.waitForTimeout(500);
  }
  console.log('[info] aborted during outage', aborted, JSON.stringify(await page.evaluate(async () => { const b = (await import('/src/store/index.ts')).useStore.getState().backend; return { s: b.status, m: b.message, e: b.error }; })));
  expect(aborted).toBeGreaterThan(3);
  blocked = false;
  const back = Date.now();
  await expect.poll(() => sql(`select data->>'status' from aitask_entities where entity_id='TASK-qa-loose'`), { timeout: 40_000, intervals: [100] }).toBe('In Progress');
  console.log('[timing] saved after the connection returned', Date.now() - back, 'ms');
  await expectSettled(page);
  await expect(retry).toHaveCount(0);
});

test('a save cut off by going offline is sent as soon as the browser is back online', async ({ page, context }) => {
  page.on('console', m => { if (m.text().includes('DEBUGSYNC')) console.log('[info] dbg', m.text().slice(0, 300)); });
  await signIn(page, 'staff');
  await page.goto('/tasks');
  await expectSettled(page);
  const start = page.getByRole('button', { name: 'Start work: Loose design task', exact: true });
  await expect(start).toBeVisible({ timeout: 15_000 });
  let offline = false;
  await page.route('**/rest/v1/rpc/aitask_execute_command', async route => {
    if (offline) { await route.abort('internetdisconnected'); return; }
    await route.continue();
  });
  offline = true;
  await context.setOffline(true);
  // The save was already on its way when the connection went.
  await start.evaluate(button => (button as HTMLButtonElement).click());
  const retry = page.getByRole('button', { name: /Retry my changes|Restore saved data/ });
  const seen = new Set<string>();
  for (let i = 0; i < 30; i += 1) {
    await expect(retry).toHaveCount(0);
    seen.add(await page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().backend.status));
    await page.waitForTimeout(500);
  }
  console.log('[info] offline statuses', [...seen].join(','));
  expect(seen.has('upgrade_required')).toBe(false);
  console.log('[info] offline backend', JSON.stringify(await page.evaluate(async () => { const b = (await import('/src/store/index.ts')).useStore.getState().backend; return { s: b.status, m: b.message, l: b.hasLocalChanges }; })));
  offline = false;
  await context.setOffline(false);
  const back = Date.now();
  page.on('request', r => console.log('[info] req', Date.now() - back, r.method(), r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 90)));
  page.on('requestfailed', r => console.log('[info] reqfail', Date.now() - back, r.url().slice(-60), r.failure()?.errorText));
  void 0; page.on('console', m => console.log('[info] console', m.type(), m.text().slice(0, 200)));
  for (let i = 0; i < 4; i += 1) { await page.waitForTimeout(3000); console.log('[info] after', Date.now() - back, JSON.stringify(await page.evaluate(async () => { const b = (await import('/src/store/index.ts')).useStore.getState().backend; return { s: b.status, m: b.message, l: b.hasLocalChanges, sv: b.isSaving, e: b.error }; }))); }
  await expect.poll(() => sql(`select data->>'status' from aitask_entities where entity_id='TASK-qa-loose'`), { timeout: 40_000, intervals: [100] }).toBe('In Progress');
  console.log('[timing] offline save sent after reconnect', Date.now() - back, 'ms');
  await expectSettled(page);
  await expect(retry).toHaveCount(0);
});

test('independent and opener-copied tabs retain a pending task and save it once', async ({ page, context }) => {
  await signIn(page, 'staff');
  await page.goto('/tasks');
  await expectSettled(page);
  let blocked = true;
  const attempted: string[] = [];
  const answers: { id: string; result: 'saved' | 'already saved' | 'out of date' | 'other' }[] = [];
  const taskVersion = () => Number(sql(`select version from aitask_entities where entity_id='TASK-qa-loose'`));
  const versionBefore = taskVersion();
  await context.route('**/rest/v1/rpc/aitask_execute_command', async route => {
    const id = (route.request().postDataJSON() as { p_command_id: string }).p_command_id;
    attempted.push(id);
    if (blocked) { await route.abort('connectionreset'); return; }
    const response = await route.fetch();
    const answer = await response.json().catch(() => null) as { ok?: boolean; code?: string; replayed?: boolean } | null;
    answers.push({ id, result: answer?.ok ? (answer.replayed ? 'already saved' : 'saved') : answer?.code === 'CONFLICT' ? 'out of date' : 'other' });
    await route.fulfill({ response });
  });
  await page.getByRole('button', { name: 'Start work: Loose design task', exact: true }).click();
  await expect.poll(() => attempted.length, { timeout: 15_000 }).toBeGreaterThan(0);
  const commandId = attempted[0];
  await expect.poll(() => page.evaluate(id => Object.values(sessionStorage).some(value => value.includes(id)), commandId)).toBe(true);
  const independent = await context.newPage();
  await independent.goto('/tasks');
  expect(await independent.evaluate(id => Object.values(sessionStorage).some(value => value.includes(id)), commandId)).toBe(false);
  const popupPromise = context.waitForEvent('page');
  await page.evaluate(() => window.open('/tasks', '_blank'));
  const popup = await popupPromise;
  await popup.waitForLoadState('domcontentloaded');
  expect(await popup.evaluate(id => Object.values(sessionStorage).some(value => value.includes(id)), commandId)).toBe(true);
  await expect.poll(() => attempted.filter(id => id === commandId).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  blocked = false;
  await Promise.all([page.evaluate(() => window.dispatchEvent(new Event('online'))), popup.evaluate(() => window.dispatchEvent(new Event('online')))]);
  await expect.poll(() => sql(`select data->>'status' from aitask_entities where entity_id='TASK-qa-loose'`), { timeout: 40_000 }).toBe('In Progress');
  await expect.poll(() => sql(`select count(*) from aitask_command_receipts where command_id='${commandId}'::uuid`)).toBe('1');
  // Both tabs hold the same save, so both may send it. The first one is saved;
  // the other is told the workspace moved on, resends, and hears it is already saved.
  const results = () => answers.filter(answer => answer.id === commandId).map(answer => answer.result);
  await expectSettled(page);
  await expectSettled(popup);
  await page.waitForTimeout(3000);
  expect(results().filter(result => result === 'saved')).toHaveLength(1);
  expect(results()).not.toContain('other');
  if (results().length > 1) expect(results().at(-1)).toBe('already saved');
  expect(taskVersion()).toBe(versionBefore + 1);
  for (const tab of [page, popup]) await expect(tab.getByRole('button', { name: /Retry my changes|Restore saved data/ })).toHaveCount(0);
});

test('a release notice already read is asked about once, not on every page', async ({ page, browser }) => {
  await signIn(page, 'pm');
  await expect.poll(() => sql("select count(*) from public.aitask_release_notice_acknowledgements")).not.toBe('0');
  // A new window has no memory of the notice; only the server knows it was read.
  const later = await (await browser.newContext()).newPage();
  let asked = 0;
  later.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('aitask_get_release_notice_acknowledgement')) asked += 1;
  });
  await later.goto('/login');
  await later.getByLabel('Email').fill('pm@local.test');
  await later.getByLabel('Password').fill(PASSWORD);
  await later.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect.poll(() => asked).toBeGreaterThan(0);
  await expectSettled(later);
  asked = 0;
  for (const path of ['/calendar', '/projects', '/reports']) {
    await later.locator(`nav a[href="${path}"]`).first().click();
    await expect(later).toHaveURL(new RegExp(`${path}$`));
    await later.waitForTimeout(400);
  }
  expect(asked).toBe(0);
  await later.context().close();
});

test('each month keeps its own services and price', async ({ page, browser }, testInfo) => {
  const total = (parent: string) => sql(`select data->>'totalMinor' from aitask_entities where entity_type='service_pricing_snapshot' and data->>'parentId'='${parent}'`);
  const services = (id: string) => sql(`select string_agg((i->>'name')||' x'||(i->>'quantity'), ', ') from aitask_entities e, jsonb_array_elements(e.data->'serviceItems') i where e.entity_id='${id}'`);
  await signIn(page, 'pm');

  // Last month: one more service and its own price.
  await page.goto('/clients/CL-qa?tab=services&cycleId=SC-qa-oct');
  await page.getByRole('button', { name: 'Edit services and price' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit services and price' });
  await expect(dialog).toContainText('Only this month changes.');
  await dialog.getByLabel('Unit price (MYR)').fill('864');
  await dialog.getByRole('button', { name: 'Add service', exact: true }).click();
  await dialog.getByLabel('Service name').last().fill('Reels');
  await dialog.getByLabel('Unit', { exact: true }).last().fill('video');
  await dialog.getByLabel('Unit price (MYR)').last().fill('1000');
  await page.screenshot({ path: testInfo.outputPath('month-dialog.png') });
  await dialog.getByRole('button', { name: 'Save this month' }).click();
  await expect(page.getByText('This month was updated. Other months were not changed.')).toBeVisible();
  await expectSettled(page);
  expect(total('SC-qa-oct')).toBe('272800');
  expect(services('SC-qa-oct')).toBe('Social Posts x2, Reels x1');
  expect(services('SC-qa-nov')).toBe('Social Posts x2');
  expect(services('PLN-qa')).toBe('Social Posts x2');
  expect(total('SC-qa-nov')).toBe('');
  // A plan edit would change the running month, so it is not offered here.
  await page.getByText('Plan settings', { exact: true }).click();
  await expect(page.getByText('You are viewing another month. Open the current month to edit the running plan.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit plan', exact: true })).toHaveCount(0);

  // This month gets its own price; a later plan edit leaves both months alone.
  await page.goto('/clients/CL-qa?tab=services&cycleId=SC-qa-nov');
  await page.getByRole('button', { name: 'Edit services and price' }).click();
  await dialog.getByLabel('Unit price (MYR)').fill('1500');
  await dialog.getByRole('button', { name: 'Save this month' }).click();
  await expect(dialog).toHaveCount(0);
  await expectSettled(page);
  await page.getByText('Plan settings', { exact: true }).click();
  await page.getByRole('button', { name: 'Edit plan', exact: true }).click();
  const plan = page.getByRole('dialog', { name: 'Edit plan' });
  await expect(plan).toContainText('This month has its own services and price, so it stays as it is.');
  await plan.getByLabel('Unit price (MYR)').fill('5');
  await plan.getByRole('button', { name: 'Save plan' }).click();
  await expect(page.getByText('Plan updated. This month has its own services and price, so it was not changed.')).toBeVisible();
  await expectSettled(page);
  expect([total('SC-qa-oct'), total('SC-qa-nov'), total('PLN-qa')]).toEqual(['272800', '300000', '1000']);

  // The right figures are still there after a reload.
  await page.reload();
  await expect(page.getByText('RM 3,000.00').first()).toBeVisible();
  await page.goto('/clients/CL-qa?tab=services&cycleId=SC-qa-oct');
  await expect(page.getByText('RM 2,728.00').first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('last-month.png'), fullPage: true });

  // The boss sees what the month costs, not the plan's RM 10.
  const context = await browser.newContext();
  const boss = await context.newPage();
  await signIn(boss, 'boss');
  await boss.goto('/?tab=portfolio');
  const operations = boss.getByRole('region', { name: /Company operations/ });
  await expect(operations).toContainText('Contracted monthly value');
  await expect(operations).toContainText('3,000.00');

  // Both have last month open: the second save is refused, not written over the first.
  await boss.goto('/clients/CL-qa?tab=services&cycleId=SC-qa-oct');
  await boss.getByRole('button', { name: 'Edit services and price' }).click();
  const bossDialog = boss.getByRole('dialog', { name: 'Edit services and price' });
  await bossDialog.getByLabel('Unit price (MYR)').first().fill('1');
  await page.getByRole('button', { name: 'Edit services and price' }).click();
  await dialog.getByLabel('Unit price (MYR)').first().fill('900');
  await dialog.getByRole('button', { name: 'Save this month' }).click();
  await expect(dialog).toHaveCount(0);
  await bossDialog.getByRole('button', { name: 'Save this month' }).click();
  await expect(bossDialog).toContainText('This month was changed by someone else while you had it open.');
  await boss.screenshot({ path: testInfo.outputPath('changed-elsewhere.png') });
  expect(total('SC-qa-oct')).toBe('280000');
  await context.close();
});

test('PM follow-up, full payment and void survive reload on Supabase', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await signIn(page, 'pm');
  await page.addLocatorHandler(page.getByRole('dialog',{name:'Welcome to AiTask'}), async dialog=>{
    await dialog.getByRole('button',{name:'Explore on my own'}).click();
  });
  await page.goto('/clients/CL-qa?tab=services&cycleId=SC-qa-nov');
  await page.getByRole('button', { name: 'Edit services and price' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit services and price' });
  await edit.getByLabel('Unit price (MYR)').fill('1500');
  await edit.getByRole('button', { name: 'Save this month' }).click();
  await expect(edit).toHaveCount(0);
  await expectSettled(page);

  const context = await browser.newContext();
  const boss = await context.newPage();
  await signIn(boss,'boss');
  await boss.addLocatorHandler(boss.getByRole('dialog',{name:'Welcome to AiTask'}), async dialog=>{
    await dialog.getByRole('button',{name:'Explore on my own'}).click();
  });
  const today = sql("select (now() at time zone 'Asia/Kuala_Lumpur')::date");
  const proof = {name:'receipt.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')};
  async function verify(first: boolean) {
    await boss.goto('/reports?view=billing&billingView=reconciliation&billingCompany=CL-qa');
    const item = boss.locator('li').filter({has:boss.locator('a[href*="cycleId=SC-qa-nov"]')}).last();
    await item.locator('summary').filter({hasText:'Invoice and reconciliation'}).click();
    if (first) {
      await item.getByLabel('Invoice number').fill('QA-INV-1');
      await item.getByLabel('Invoice date').fill(today);
      await item.getByLabel('Payment due date').fill(today);
      await item.getByLabel('Invoice file').setInputFiles(proof);
    } else await expect(item.getByLabel('Invoice number')).toHaveValue('QA-INV-1');
    await item.getByLabel('Verification status').selectOption('verified');
    await item.getByRole('button',{name:'Save review'}).click();
    await expect(item).toHaveCount(0);
    expect(sql("select max(revision) from aitask_invoice_reviews where cycle_id='SC-qa-nov' and decision='verified'")).toBe(first ? '1' : '2');
  }
  await verify(true);
  const reminders = '/reports?view=billing&billingView=reminders&billingCompany=CL-qa#follow-SC-qa-nov';
  await page.goto(reminders);
  const follow = page.getByRole('region', { name: 'Outstanding in selected month' });
  await follow.getByLabel('Collection PIC').selectOption('qa-pm');
  await follow.getByLabel('Contact status').selectOption('promised');
  await follow.getByLabel('Promised payment date').fill(today);
  await follow.getByLabel('Internal follow-up note').fill('QA receipt confirmation');
  await follow.getByRole('button', { name: 'Mark followed up' }).click();
  await expect(follow).toContainText('Follow-up saved');
  await page.reload();
  await expect(follow).toContainText('QA receipt confirmation');
  await expect(follow.getByText(/Collection PIC.*QA PM/).first()).toBeVisible();
  await follow.getByLabel('Internal follow-up note').fill('QA second note');
  await follow.getByRole('button',{name:'Mark followed up'}).click();
  await expect(follow).toContainText('QA second note');
  expect(sql("select pic_id||'|'||promised_on::text from aitask_payment_followups where cycle_id='SC-qa-nov' and note='QA second note'")).toBe('qa-pm|'+today);
  await follow.getByRole('link', { name: 'Payment records' }).click();
  await page.getByRole('link', { name: 'Manage month payments' }).click();
  const row = page.locator('#payment-SC-qa-nov');
  await row.getByRole('button', { name: 'Full payment', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Payment records' });
  await expect(dialog.getByLabel('Amount (MYR)')).toHaveValue('3000.00');
  await dialog.getByLabel('Payment method').selectOption('Bank transfer');
  await dialog.getByLabel('Payment reference').fill('TXN-1234');
  await dialog.getByLabel('Proof of payment').setInputFiles(proof);
  await dialog.getByRole('button', { name: 'Record payment', exact: true }).click();
  await expect(dialog.getByRole('listitem')).toContainText('3,000.00');
  await expectSettled(page);
  await page.reload();
  await row.getByRole('button', { name: 'Payment records', exact: true }).click();
  await expect(dialog).toContainText('TXN-1234');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button',{name:'Download evidence'}).click();
  expect(await (await download).failure()).toBeNull();
  await dialog.getByRole('button', { name: 'Void receipt' }).click();
  await dialog.getByLabel('Reason for voiding').fill('QA correction');
  await dialog.locator('form').getByRole('button', { name: 'Void receipt' }).click();
  await expect(dialog.getByRole('listitem')).toContainText('Voided');
  await expectSettled(page);
  await page.goto(reminders);
  await expect(follow).toContainText('No outstanding balance in this month.');
  await verify(false);
  await context.close();
  await page.reload();
  await expect(follow).toContainText('3,000.00');
  await expect(follow).toContainText('Payment voided');
  await expect(follow).toContainText('QA receipt confirmation');
  expect(sql("select count(*) from aitask_entities where entity_type='service_cycle_payment' and data->>'cycleId'='SC-qa-nov' and data->>'voidReason'='QA correction'")).toBe('1');
});

test('PM renewal is visible to Boss after a Supabase reload',async({page,browser})=>{
  test.setTimeout(120_000);
  sql("update aitask_entities set data=data||jsonb_build_object('contractEndDate', (now() at time zone 'Asia/Kuala_Lumpur')::date+7) where workspace_id='aitask-main' and entity_type='client_plan' and entity_id='PLN-qa'");
  const context=await browser.newContext();
  const boss=await context.newPage();
  const rejected:number[]=[];
  for (const viewer of [page,boss]) {
    viewer.on('response',r=>{if(r.url().includes('/aitask_plan_renewals') && r.status()>=400) rejected.push(r.status());});
    await signIn(viewer,viewer===page?'pm':'boss');
    await viewer.addLocatorHandler(viewer.getByRole('dialog',{name:'Welcome to AiTask'}),async dialog=>{
      await dialog.getByRole('button',{name:'Explore on my own'}).click();
    });
    await viewer.goto(viewer===page?'/manage':'/');
    const region=viewer.getByRole('region',{name:viewer===page?'Portfolio briefing':'Financial overview'});
    await region.getByText(/Renewal tracker/).click();
    await region.locator('summary').filter({hasText:'QA Plan'}).click();
    if(viewer===page){
      await region.getByText('Update renewal').click();
      await region.getByLabel('Renewal status').selectOption('negotiating');
      await region.getByLabel('Expected renewal value (MYR)').fill('1234.56');
      await region.getByText('Save renewal').click();
    }
    await expect(region.getByText(/1,234.56/)).toBeVisible();
  }
  expect(rejected).toEqual([]);
  await context.close();
});
