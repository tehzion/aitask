// Signs in through a private client link against real Auth on the disposable
// stack, using the same code as the aitask-client-link Edge Function.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { openClientLink } from '../supabase/functions/aitask-client-link/openLink.ts';

const url = process.env.AITASK_LOCAL_TEST_URL;
const container = process.env.AITASK_LOCAL_TEST_DB;
if (!url || new URL(url).hostname !== '127.0.0.1' || new URL(url).protocol !== 'http:' || !container?.startsWith('supabase_db_aitask-')) throw new Error('A disposable local release-test stack is required.');
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, process.env.AITASK_LOCAL_TEST_SECRET, options);
const publicClient = () => createClient(url, process.env.AITASK_LOCAL_TEST_PUBLIC, options);
const sql = query => execFileSync('docker', ['exec', '-i', container, 'psql', '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'], { input: query, stdio: ['pipe', 'pipe', 'pipe'] }).toString().trim();
const workspace = `client-link-check-${randomUUID()}`;
const email = `pm-${randomUUID()}@aitask.local`;
const password = `Local-${randomUUID()}!`;
const linkLogins = () => Number(sql("select count(*) from auth.users where raw_app_meta_data ? 'aitask_client_link';"));
let pmAuthId;
try {
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(created.error);
  pmAuthId = created.data.user.id;
  sql(`insert into public.aitask_workspaces(id,name) values('${workspace}','Client link QA');
    insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,department,departments) values('pm-${workspace}','${workspace}','${pmAuthId}','PM','${email}','Project Manager','Management',array['Management']);
    insert into public.aitask_entities(workspace_id,entity_type,entity_id,data) values
      ('${workspace}','client','CL','{"id":"CL","clientName":"Link QA","phone":"012-345 6789","createdBy":"pm-${workspace}"}'),
      ('${workspace}','client','CL2','{"id":"CL2","clientName":"Other QA","phone":"012-345 0000","createdBy":"pm-${workspace}"}');`);
  const pm = publicClient();
  assert.ifError((await pm.auth.signInWithPassword({ email, password })).error);
  const link = async () => {
    const result = await pm.rpc('aitask_create_client_link', { p_workspace_id: workspace, p_client_id: 'CL' });
    assert.ifError(result.error);
    assert.equal(result.data.ok, true);
    return result.data.token;
  };
  const token = await link();
  const before = linkLogins();

  assert.equal((await openClientLink(admin, 'x'.repeat(43), '456789')).reason, 'unavailable', 'digits without a link');
  assert.deepEqual(await openClientLink(admin, token, '000000'), { ok: false, reason: 'wrong_digits', attemptsLeft: 4 });
  assert.equal(linkLogins(), before, 'wrong digits make no login');

  // Two people of one company open the first link at the same time.
  const opened = await Promise.all([openClientLink(admin, token, '456789'), openClientLink(admin, token, '456789')]);
  assert.ok(opened.some(result => result.ok), 'the link opens');
  assert.equal(linkLogins(), before + 1, 'and shares one login');
  const again = await openClientLink(admin, token, '456789');
  assert.equal(again.ok, true, 'the link can be used again');

  const client = publicClient();
  const signedIn = await client.auth.verifyOtp({ token_hash: again.tokenHash, type: 'magiclink' });
  assert.ifError(signedIn.error);
  const portal = await client.rpc('aitask_read_client_portal', { p_workspace_id: workspace });
  assert.ifError(portal.error);
  assert.deepEqual(portal.data.clients.map(item => item.id), ['CL'], 'only its own company');
  assert.ok((await client.auth.updateUser({ password: `Local-${randomUUID()}!` })).error, 'no password can be set');
  assert.ok((await publicClient().auth.verifyOtp({ token_hash: again.tokenHash, type: 'magiclink' })).error, 'the sign-in token works once');

  const cancelled = await pm.rpc('aitask_revoke_client_links', { p_workspace_id: workspace, p_client_id: 'CL' });
  assert.ifError(cancelled.error);
  assert.ok((await client.rpc('aitask_read_client_portal', { p_workspace_id: workspace })).error, 'a cancelled session reads nothing');
  assert.ok((await client.auth.refreshSession()).error, 'and cannot be renewed');
  assert.equal((await openClientLink(admin, token, '456789')).reason, 'unavailable', 'the cancelled link stays closed');
  assert.equal(linkLogins(), before, 'the login is deleted');

  const fresh = await openClientLink(admin, await link(), '456789');
  assert.equal(fresh.ok, true, 'a new link works after cancelling');
  assert.ifError((await publicClient().auth.verifyOtp({ token_hash: fresh.tokenHash, type: 'magiclink' })).error);
  console.log('[client-link] Private client link sign-in passed.');
} finally {
  // The stack is disposable; change history keeps the workspace row on purpose.
  sql(`delete from auth.users where id in (select auth_user_id from public.aitask_members where workspace_id='${workspace}' and auth_user_id <> '${pmAuthId || randomUUID()}');`);
  if (pmAuthId) await admin.auth.admin.deleteUser(pmAuthId);
}
