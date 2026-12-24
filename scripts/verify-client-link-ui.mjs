// A PM sends a private link; the client opens it on a phone, approves the
// delivery, and is signed out as soon as the PM cancels the link.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { build, preview } from 'vite';
import { chromium, expect as baseExpect } from '@playwright/test';
import { openClientLink } from '../supabase/functions/aitask-client-link/openLink.ts';

// A busy machine can take longer than the default five seconds.
const expect = baseExpect.configure({ timeout: 45000 });
const url = process.env.AITASK_LOCAL_TEST_URL;
const container = process.env.AITASK_LOCAL_TEST_DB;
if (!url || new URL(url).hostname !== '127.0.0.1' || new URL(url).protocol !== 'http:' || !container?.startsWith('supabase_db_aitask-')) throw new Error('A disposable local release-test stack is required.');
// The release stack runs without the Edge runtime, so its answer comes from
// the same code here. Set AITASK_REAL_EDGE_FUNCTION=true where it is served.
const realFunction = process.env.AITASK_REAL_EDGE_FUNCTION === 'true';
const shots = process.env.AITASK_SCREENSHOT_DIR;
const admin = createClient(url, process.env.AITASK_LOCAL_TEST_SECRET, { auth: { persistSession: false, autoRefreshToken: false } });
const sql = query => execFileSync('docker', ['exec', '-i', container, 'psql', '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'], { input: query, stdio: ['pipe', 'pipe', 'pipe'] }).toString().trim();
const email = `link-pm-${randomUUID()}@aitask.local`;
const password = `Local-${randomUUID()}!`;
const noticeId = /RELEASE_NOTICE_ID = '([^']+)'/.exec(readFileSync(new URL('../src/lib/releaseNotice.ts', import.meta.url), 'utf8'))[1];
let pmAuthId;
let buildDir;
let server;
let browser;
try {
  assert.equal(sql("select count(*) from public.aitask_members where workspace_id='aitask-main';"), '0', 'validation workspace must be empty');
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(created.error);
  pmAuthId = created.data.user.id;
  const insert = (type, data) => sql(`insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values('aitask-main','${type}','${data.id}','${JSON.stringify(data)}'::jsonb);`);
  sql(`insert into public.aitask_workspaces(id,name) values('aitask-main','Isolated link QA') on conflict(id) do nothing;
    insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,department,departments,must_reset_password) values('link-pm','aitask-main','${pmAuthId}','Link PM','${email}','Project Manager','Management',array['Management'],false);
    insert into public.aitask_release_notice_acknowledgements(workspace_id,member_id,notice_id) values('aitask-main','link-pm','${noticeId}');`);
  insert('client', { id: 'link-company', clientName: 'Link Cafe', phone: '012-345 6789', createdBy: 'link-pm', createdAt: '2026-12-01', updatedAt: '2026-12-01' });
  insert('task', { id: 'link-task', title: 'Menu poster', description: 'A3 poster', clientId: 'link-company', clientName: 'Link Cafe', serviceType: 'Design', visibility: 'client-visible', department: 'Designer', assignedTo: '', createdBy: 'link-pm', assignedBy: 'link-pm', accountableLeadId: 'link-pm', startDate: '2026-12-01', dueDate: '2026-12-30', priority: 'Medium', status: 'Completed', isCompleted: true, completedAt: '2026-12-20T00:00:00.000Z', completionPercentage: 100, revisionCount: 0, clientApprovalStatus: 'Pending', isRecurring: false });

  // Start the function's cold boot while the PM half of the check runs.
  const warm = realFunction ? fetch(`${url}/functions/v1/aitask-client-link`, { method: 'POST', headers: { Origin: 'http://127.0.0.1:5181', 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'A'.repeat(43), digits: '000000' }) }) : undefined;
  process.env.VITE_SUPABASE_URL = url;
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = process.env.AITASK_LOCAL_TEST_PUBLIC;
  process.env.VITE_AITASK_BACKEND = 'supabase';
  process.env.VITE_AITASK_SHOW_DEMO_LOGIN = 'false';
  // A built app loads fast even on a busy machine. Repeat runs can keep the build.
  const outDir = process.env.AITASK_UI_BUILD_DIR || (buildDir = mkdtempSync(join(tmpdir(), 'aitask-link-ui-')));
  if (!existsSync(join(outDir, 'index.html'))) await build({ mode: 'local-check', build: { outDir, emptyOutDir: true }, logLevel: 'error' });
  server = await preview({ mode: 'local-check', configFile: false, build: { outDir }, preview: { host: '127.0.0.1', port: realFunction ? 5181 : 57400 + (process.pid % 300), strictPort: true }, logLevel: 'error' });
  const base = server.resolvedUrls.local[0];
  browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome' });
  const shot = (page, name) => (shots ? page.screenshot({ path: `${shots}/${name}.png` }) : undefined);

  const pmContext = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1360, height: 900 } });
  await pmContext.route('https://wa.me/**', route => route.fulfill({ contentType: 'text/html', body: 'WhatsApp' }));
  const pm = await pmContext.newPage();
  pm.setDefaultTimeout(20000);
  await pm.goto(`${base}login`);
  await pm.getByLabel(/email/i).first().fill(email);
  await pm.locator('input[type="password"]').first().fill(password);
  await pm.locator('form button[type="submit"]').first().click();
  await expect(pm.getByRole('button', { name: 'Logout' })).toBeVisible();
  await pm.goto(`${base}clients/link-company`);
  const panel = pm.getByTestId('client-link-panel');
  const popup = pm.waitForEvent('popup');
  await panel.getByRole('button', { name: 'Send on WhatsApp', exact: true }).click();
  const whatsApp = await popup;
  await whatsApp.waitForURL('https://wa.me/**');
  const sent = new URL(whatsApp.url());
  assert.equal(sent.pathname, '/60123456789', 'the message goes to the saved number');
  assert.equal(await whatsApp.evaluate(() => window.opener), null, 'and cannot reach back into the app');
  const companyLink = await panel.getByLabel('Private link').inputValue();
  assert.ok(sent.searchParams.get('text').includes(companyLink), 'with the link in it');
  assert.ok(!sent.searchParams.get('text').includes('456789'), 'and without the digits');
  await expect(panel.getByText('Not opened yet')).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  await shot(pm, 'pm-panel');

  await pm.goto(`${base}tasks?taskId=link-task`);
  await pm.getByRole('button', { name: 'Get link', exact: true }).click();
  const link = await pm.getByLabel('Private link').inputValue();
  await pm.getByLabel('Private link').scrollIntoViewIfNeeded();
  await shot(pm, 'pm-delivery');

  const clientContext = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  if (!realFunction) await clientContext.route('**/functions/v1/aitask-client-link', async route => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    const { token, digits } = route.request().postDataJSON();
    return route.fulfill({ headers, json: await openClientLink(admin, token, digits) });
  });
  const client = await clientContext.newPage();
  client.setDefaultTimeout(20000);
  const requested = [];
  client.on('request', request => requested.push(request.url()));
  if (warm) assert.equal((await warm).status, 200);
  await client.goto(link);
  const digits = client.getByLabel('Last 6 digits');
  await expect(digits).toBeVisible();
  await expect(client).toHaveURL(`${base}client-link`);
  await shot(client, 'client-digits');
  await digits.fill('111111');
  await client.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(client.getByRole('alert')).toHaveText('Those digits do not match. Tries left: 4.');
  await shot(client, 'client-wrong');
  await digits.fill('012-345 6789');
  await client.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(client).toHaveURL(`${base}tasks?taskId=link-task`);
  await shot(client, 'client-landing');
  const delivery = client.getByRole('dialog', { name: 'Delivery details' });
  await expect(delivery).toBeVisible();
  await expect(client.getByText('Welcome to AiTask')).toHaveCount(0);
  await shot(client, 'client-delivery');
  assert.ok(requested.every(address => !address.includes(new URL(link).hash.slice(1))), 'the secret is never part of a request address');
  await delivery.getByRole('button', { name: /accept|approve/i }).first().click();
  await expect.poll(() => sql("select data->>'clientApprovalStatus' from public.aitask_entities where workspace_id='aitask-main' and entity_id='link-task';"), { timeout: 20000 }).toBe('Approved');
  assert.equal(sql("select member.name from public.aitask_entities approval join public.aitask_members member on member.id=approval.data->>'userId' where approval.workspace_id='aitask-main' and approval.entity_type='approval';"), 'Link Cafe (client link)', 'the approval says it came through the client link');
  await client.goto(`${base}settings`);
  await expect(client.getByText('Client Access')).toBeVisible();
  await expect(client.getByLabel('Current password')).toHaveCount(0);
  await expect(client.getByLabel('Email')).toHaveCount(0);

  await pm.goto(`${base}clients/link-company`);
  await panel.getByRole('button', { name: 'Cancel links', exact: true }).click();
  await pm.getByRole('dialog').getByRole('button', { name: 'Cancel links', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Cancel links', exact: true })).toHaveCount(0);
  await client.goto(base);
  await expect(client.getByText('Open the link you were sent')).toBeVisible();
  await expect(client).toHaveURL(`${base}client-link`);
  await client.goto(link);
  await digits.fill('456789');
  await client.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(client.getByText('This link no longer works')).toBeVisible();
  await shot(client, 'client-cancelled');
  console.log('[client-link-ui] PM link, client approval and cancel passed.');
} catch (error) {
  console.error('[client-link-ui]', error);
  // Test data only, so it is safe to print what each page was showing.
  for (const page of browser?.contexts().flatMap(context => context.pages()) || []) {
    const text = await page.locator('body').innerText({ timeout: 2000 }).catch(() => '(no page text)');
    console.error('[client-link-ui] Page', new URL(page.url()).pathname, text.replace(/\s+/g, ' ').slice(0, 600));
  }
  if (shots && browser) for (const [i, page] of browser.contexts().flatMap(context => context.pages()).entries()) await page.screenshot({ path: `${shots}/failure-${i}.png` }).catch(() => undefined);
  throw error;
} finally {
  await browser?.close();
  let shutdownTimer;
  await Promise.race([server?.close(), new Promise(resolve => { shutdownTimer = setTimeout(resolve, 10_000); })]);
  clearTimeout(shutdownTimer);
  if (buildDir) rmSync(buildDir, { recursive: true, force: true });
  // The stack is disposable, but later checks need an empty main workspace.
  sql("delete from public.aitask_entities where workspace_id='aitask-main' and entity_type <> 'custom_role'; delete from public.aitask_members where workspace_id='aitask-main';");
  if (pmAuthId) await admin.auth.admin.deleteUser(pmAuthId);
}
// A stalled server shutdown must not keep this finished check alive.
process.exit(0);
