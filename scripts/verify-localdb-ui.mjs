// Runs the browser tests in e2e/localdb against a disposable database: the real
// app, real sign-in and real saves. The rollout check starts the database and
// calls this last, because the tests replace the workspace's records.
import { execFileSync, spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { createServer } from 'vite';

const url = process.env.AITASK_LOCAL_TEST_URL;
const container = process.env.AITASK_LOCAL_TEST_DB;
if (!url || new URL(url).hostname !== '127.0.0.1' || new URL(url).protocol !== 'http:' || !container?.startsWith('supabase_db_aitask-supabase-validation-')) throw new Error('A disposable local release-test stack is required.');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const admin = createClient(url, process.env.AITASK_LOCAL_TEST_SECRET, { auth: { persistSession: false, autoRefreshToken: false } });
const sql = query => execFileSync('docker', ['exec', '-i', container, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'], { input: query }).toString().trim();
const databasePort = execFileSync('docker', ['port', container, '5432/tcp']).toString().match(/:(\d+)\s*$/m)?.[1];
if (!databasePort) throw new Error('The disposable database has no local port.');

const accounts = [
  { who: 'boss', name: 'QA Boss', role: 'Project Manager', department: 'Management', boss: true },
  { who: 'pm', name: 'QA PM', role: 'Project Manager', department: 'Management' },
  { who: 'hod', name: 'QA HOD', role: 'HOD', department: 'Designer' },
  { who: 'staff', name: 'QA Staff', role: 'Staff', department: 'Designer' },
];
const created = [];
let server;
let exitCode = 1;
try {
  // Records left by the earlier checks. Only ever the disposable workspace.
  sql(`begin; select set_config('aitask.cascade_delete','true',true);
    delete from public.aitask_entities where workspace_id='aitask-main' and entity_type not in ('custom_role','task_status');
    delete from public.aitask_members where workspace_id='aitask-main';
    insert into public.aitask_workspaces(id,name) values('aitask-main','Local database QA') on conflict(id) do nothing; commit;`);
  for (const account of accounts) {
    const email = `${account.who}@local.test`;
    const result = await admin.auth.admin.createUser({ email, password: 'LocalQa-2026!', email_confirm: true });
    if (result.error) throw result.error;
    created.push(result.data.user.id);
    sql(`insert into public.aitask_members(id,workspace_id,auth_user_id,name,email,role,department,departments,must_reset_password,is_super_admin)
      values('qa-${account.who}','aitask-main','${result.data.user.id}','${account.name}','${email}','${account.role}','${account.department}',array['${account.department}'],false,${Boolean(account.boss)});`);
  }
  Object.assign(process.env, {
    VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: process.env.AITASK_LOCAL_TEST_PUBLIC,
    VITE_AITASK_BACKEND: 'supabase', VITE_AITASK_SHOW_DEMO_LOGIN: 'false',
  });
  const port = 57300 + (process.pid % 300);
  server = await createServer({ root, server: { host: '127.0.0.1', port, strictPort: true, hmr: false }, logLevel: 'error' });
  await server.listen();
  exitCode = await new Promise((resolve, reject) => {
    const tests = spawn(join(root, 'node_modules', '.bin', 'playwright'), ['test', '-c', 'e2e/localdb/playwright.localdb.config.ts', ...process.argv.slice(2)], {
      cwd: root, stdio: 'inherit',
      env: { ...process.env, AITASK_LOCALDB_ALLOW_RESET: 'yes', AITASK_LOCALDB_DB_PORT: databasePort, LOCALDB_PORT: String(port) },
    });
    tests.on('error', reject);
    tests.on('close', code => resolve(code ?? 1));
  });
} finally {
  // A stalled Vite shutdown must not hold up the clean-up.
  await Promise.race([server?.close(), new Promise(resolve => setTimeout(resolve, 10_000))]);
  for (const id of created) await admin.auth.admin.deleteUser(id).catch(() => undefined);
}
if (exitCode !== 0) throw new Error('The browser tests on the disposable database failed.');
console.log('[localdb] Browser tests on the disposable database passed.');
process.exit(0);
