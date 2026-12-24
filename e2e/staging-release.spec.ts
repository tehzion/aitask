import { deploymentProtectionHeaders } from '../scripts/deployment-protection.mjs';
import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ context, baseURL }) => {
  if (!baseURL || new URL(baseURL).origin !== new URL(process.env.STAGING_PROTECTION_ORIGIN || baseURL).origin) throw new Error('Staging deployment origin mismatch.');
  await context.route('**/*', async route => {
    const headers = await deploymentProtectionHeaders(route.request().url());
    const original = route.request().headers();
    delete original['x-vercel-trusted-oidc-idp-token'];
    await route.continue({ headers: { ...original, ...headers } });
  });
});


type QaRole = 'SUPER_ADMIN' | 'OPERATION' | 'HOD' | 'PRODUCTION' | 'ACCOUNT' | 'CLIENT';

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for the authenticated staging release gate.`);
  return value;
};

const credentials = (role: QaRole) => ({
  email: required(`STAGING_QA_${role}_EMAIL`),
  password: required(`STAGING_QA_${role}_PASSWORD`),
});

const fixture = {
  clientId: 'CL-release-qa',
  clientName: 'Release QA Client',
  operationTaskId: 'TASK-release-qa-operation',
  productionTaskId: 'TASK-release-qa-client',
  approvalTaskId: 'TASK-release-qa-approval',
  accountTaskId: 'TASK-release-qa-account',
  hodTaskId: 'TASK-release-qa-hod',
  unassignedTaskId: 'TASK-release-qa-unassigned',
  conflictTaskId: 'TASK-release-qa-conflict',
  foreignTaskId: 'TASK-release-qa-foreign',
};

const signIn = async (page: Page, role: QaRole) => {
  const account = credentials(role);
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(url => !/\/login$/.test(url.pathname));
  if (/\/settings$/.test(page.url())) {
    throw new Error(`${role} staging account requires a password reset and cannot be used for release verification.`);
  }
  const releaseNotice = page.getByRole('button', { name: 'Happy working' });
  await releaseNotice.waitFor({ state: 'visible', timeout: 3_000 }).catch(() => undefined);
  if (await releaseNotice.isVisible().catch(() => false)) await releaseNotice.click();
};

const accessToken = async (page: Page) => page.evaluate(() => {
  const stores = [localStorage, sessionStorage];
  for (const store of stores) {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (!key?.startsWith('sb-') || !key.endsWith('-auth-token')) continue;
      try {
        const session = JSON.parse(store.getItem(key) || 'null') as {
          access_token?: string;
          currentSession?: { access_token?: string };
        } | null;
        const token = session?.access_token || session?.currentSession?.access_token;
        if (token) return token;
      } catch {
        // Ignore unrelated or incomplete persisted sessions and keep looking.
      }
    }
  }
  throw new Error('The authenticated staging session did not expose an access token.');
});

const stagingApi = () => ({
  url: required('STAGING_SUPABASE_URL').replace(/\/$/, ''),
  publishableKey: required('STAGING_SUPABASE_PUBLISHABLE_KEY'),
});

const rpc = async (page: Page, token: string, functionName: string, payload: unknown) => {
  const { url, publishableKey } = stagingApi();
  const response = await page.request.post(`${url}/rest/v1/rpc/${functionName}`, {
    headers: {
      apikey: publishableKey,
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    data: payload,
  });
  return { status: response.status(), body: await response.json() };
};

const stagingMemberVersion = async (page: Page, token: string, memberId: string) => {
  const { url, publishableKey } = stagingApi();
  const response = await page.request.get(
    `${url}/rest/v1/aitask_members?workspace_id=eq.aitask-main&id=eq.${encodeURIComponent(memberId)}&select=id,version`,
    {
      headers: {
        apikey: publishableKey,
        authorization: `Bearer ${token}`,
      },
    },
  );
  expect(response.ok()).toBeTruthy();
  const members = await response.json() as Array<{ id: string; version: number }>;
  expect(members).toHaveLength(1);
  return members[0].version;
};

const advanceClientWizard = async (page: Page, clientName: string) => {
  await page.goto('/projects');
  await page.getByRole('button', { name: 'New company' }).click();
  const clientDialog = page.getByRole('dialog', { name: 'Add a company' });
  await clientDialog.getByLabel('Company name *').fill(clientName);
  await clientDialog.getByLabel('Email').fill('release-save-client@example.test');
  await clientDialog.getByRole('button', { name: 'Save company' }).click();
  await clientDialog.getByRole('button', { name: 'Add service plan' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create service plan' });
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByRole('button', { name: /^Use standard package/ }).click();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog.getByText('Ready to save as Draft')).toBeVisible();
  return dialog;
};

test('all six release roles can access their scoped staging workspace', async ({ browser }) => {
  const checks: Array<{ role: QaRole; expected: RegExp }> = [
    { role: 'SUPER_ADMIN', expected: /AiTask|Dashboard|Delivery tracker/ },
    { role: 'OPERATION', expected: /My work/ },
    { role: 'HOD', expected: /My work|Department work/ },
    { role: 'PRODUCTION', expected: /My work/ },
    { role: 'ACCOUNT', expected: /My work/ },
    { role: 'CLIENT', expected: /Home/ },
  ];

  for (const check of checks) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await signIn(page, check.role);
    await expect(page.locator('main')).toContainText(check.expected);
    await context.close();
  }
});

test('internal roles can follow the deterministic delivery task chain', async ({ browser }) => {
  const checks: Array<{ role: QaRole; taskId: string; title: string }> = [
    { role: 'OPERATION', taskId: fixture.operationTaskId, title: 'Release QA prepare content' },
    { role: 'PRODUCTION', taskId: fixture.productionTaskId, title: 'Release QA delivery ready' },
    { role: 'ACCOUNT', taskId: fixture.accountTaskId, title: 'Release QA account follow-up' },
    { role: 'HOD', taskId: fixture.hodTaskId, title: 'Release QA HOD review' },
  ];

  for (const check of checks) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await signIn(page, check.role);
    await page.goto(`/tasks?taskId=${encodeURIComponent(check.taskId)}`);
    await expect(page.getByText(check.title, { exact: true })).toBeVisible();
    await context.close();
  }
});

test('HOD work search, assigned updates, and unassigned visibility are server-enforced', async ({ page }) => {
  await signIn(page, 'HOD');
  await page.goto(`/tasks?search=${encodeURIComponent('Release QA unassigned work')}`);
  await expect(page.getByText('Release QA unassigned work', { exact: true })).toBeVisible();

  await page.goto(`/tasks?taskId=${encodeURIComponent(fixture.hodTaskId)}`);
  const dialog = page.getByRole('dialog', { name: 'Release QA HOD review' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Send for review', exact: true }).click();
  await dialog.getByPlaceholder('Write a comment or update...').fill('HOD staging update.');
  await dialog.getByRole('button', { name: 'Send comment' }).click();
  await expect(dialog.getByText('HOD staging update.', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
});

test('a stale task version returns a conflict while preserving the draft comment', async ({ page }) => {
  await signIn(page, 'OPERATION');
  await page.goto(`/tasks?taskId=${encodeURIComponent(fixture.conflictTaskId)}`);
  const dialog = page.getByRole('dialog', { name: 'Release QA stale version fixture' });
  await expect(dialog).toBeVisible();

  await page.route('**/rest/v1/rpc/aitask_execute_command', async route => {
    const request = route.request();
    const body = request.postDataJSON() as {
      p_command_type?: string;
      p_operations?: Array<{ entityId?: string; expectedVersion?: number }>;
    } | null;
    if (body?.p_command_type === 'task.update' && body.p_operations?.some(operation => operation.entityId === fixture.conflictTaskId)) {
      await route.continue({
        postData: JSON.stringify({
          ...body,
          p_operations: body.p_operations.map(operation => operation.entityId === fixture.conflictTaskId
            ? { ...operation, expectedVersion: 1 }
            : operation),
        }),
      });
      return;
    }
    await route.continue();
  });

  const draft = 'Keep this draft while the task is refreshed.';
  await dialog.getByPlaceholder('Write a comment or update...').fill(draft);
  await dialog.getByRole('button', { name: /^(Start work|Send for review)$/ }).click();
  await expect(dialog.getByRole('alert')).toContainText(/newer|conflict|save/i);
  await expect(dialog.getByPlaceholder('Write a comment or update...')).toHaveValue(draft);
  await page.unroute('**/rest/v1/rpc/aitask_execute_command');
});

test('Account reports remain scoped to assigned work', async ({ page }) => {
  await signIn(page, 'ACCOUNT');
  await page.goto('/reports');
  const reportHeading = page.getByRole('heading', { name: 'Reports', exact: true });
  await expect(reportHeading).toBeVisible();
  await expect(reportHeading.locator('..').getByText('Internal workspace', { exact: false })).toBeVisible();

  await page.getByRole('region', { name: 'Week by week' }).getByRole('button').last().click();
  await expect(page.getByRole('region', { name: 'Week by week' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('row').filter({ hasText: 'Video Editor' })).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'Operation' })).toHaveCount(0);
});
  await expect(accountRow).toContainText('1');
  await expect(page.getByRole('row').filter({ hasText: 'Video Editor' })).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'Operation' })).toHaveCount(0);
});

test('assigned Staff can open only the service client linked to their work', async ({ page }) => {
  await signIn(page, 'OPERATION');
  await page.goto(`/clients/${encodeURIComponent(fixture.clientId)}`);
  await expect(page.getByText(fixture.clientName, { exact: true })).toBeVisible();

  await page.goto(`/clients/${encodeURIComponent('CL-release-qa-foreign')}`);
  await expect(page).toHaveURL(/\/clients$/);
  await expect(page.getByText('Release QA Foreign Company', { exact: true })).toHaveCount(0);
});

test('staging workspace preserves supplier and freelancer worker types', async ({ page }) => {
  await signIn(page, 'ACCOUNT');
  await expect(page.getByText('supplier', { exact: true })).toBeVisible();
  await expect(page.getByText('freelancer', { exact: true })).toBeVisible();
});

test('client workspace, review actions, isolation, and notification read state work', async ({ page }) => {
  await signIn(page, 'CLIENT');

  await page.goto(`/clients/${encodeURIComponent(fixture.clientId)}`);
  await expect(page.getByText(fixture.clientName, { exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Deliveries', exact: true })).toBeVisible();
  await expect(page.getByText(/linked task|internal monthly total/i)).toHaveCount(0);

  await page.goto(`/tasks?taskId=${encodeURIComponent(fixture.foreignTaskId)}`);
  await expect(page.getByText('This delivery is not available for your company.')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Delivery details' })).toHaveCount(0);

  await page.goto(`/tasks?taskId=${encodeURIComponent(fixture.productionTaskId)}`);
  const delivery = page.getByRole('dialog', { name: 'Delivery details' });
  await expect(delivery).toBeVisible();
  await delivery.getByLabel('Decision note').fill('Please adjust the release QA delivery.');
  await delivery.getByRole('button', { name: 'Request changes' }).click();
  await expect(delivery.getByText('requested changes', { exact: false })).toBeVisible();

  await page.goto(`/tasks?taskId=${encodeURIComponent(fixture.approvalTaskId)}`);
  const approval = page.getByRole('dialog', { name: 'Delivery details' });
  await expect(approval).toBeVisible();
  await approval.getByRole('button', { name: 'Approve delivery', exact: true }).click();
  await expect(approval.getByText('This delivery is approved.', { exact: true })).toBeVisible();
  await page.reload();
  const persistedApproval = page.getByRole('dialog', { name: 'Delivery details' });
  await expect(persistedApproval).toBeVisible();
  await expect(persistedApproval.getByText('This delivery is approved.', { exact: true })).toBeVisible();
  await expect(persistedApproval.getByRole('button', { name: 'Approve delivery', exact: true })).toHaveCount(0);

  await page.goto('/notifications');
  const notificationTitle = page.getByRole('heading', { name: 'Release QA delivery ready' });
  await expect(notificationTitle).toBeVisible();
  const notification = notificationTitle.locator('xpath=ancestor::article');
  await notification.getByRole('button', { name: 'Mark read' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Mark unread' })).toBeVisible();
});

test('client-plan save succeeds from the authenticated staging workspace', async ({ page }) => {
  await signIn(page, 'SUPER_ADMIN');
  const dialog = await advanceClientWizard(page, 'Release QA Saved Client');
  await dialog.getByRole('button', { name: 'Save draft plan' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Release QA Saved Client' })).toBeVisible();
});

test('an interrupted client-profile save retries the same company without a false success state', async ({ page }) => {
  const clientName = 'Release QA Profile Retry Client';
  await signIn(page, 'SUPER_ADMIN');
  await page.goto('/projects');
  await page.getByRole('button', { name: 'New company' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a company' });
  await dialog.getByLabel('Company name *').fill(clientName);
  await page.route('**/rest/v1/rpc/aitask_execute_command', route => route.abort('failed'), { times: 1 });
  await dialog.getByRole('button', { name: 'Save company' }).click();

  await expect(dialog.getByRole('heading', { name: 'Add a company' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Create project' })).toHaveCount(0);
  await expect(dialog.getByRole('alert')).toContainText(/unable|failed|network|retry|save/i);
  await expect(dialog.getByRole('button', { name: 'Retry save' })).toBeVisible();
  await expect(dialog.getByLabel('Company name *')).toBeDisabled();

  await page.unroute('**/rest/v1/rpc/aitask_execute_command');
  await dialog.getByRole('button', { name: 'Retry save' }).click();
  await expect(dialog.getByRole('heading', { name: 'Company added' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Create project' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText(clientName, { exact: true })).toHaveCount(1);
});

test('an interrupted client-plan save retries the same change without a duplicate', async ({ page }) => {
  await signIn(page, 'SUPER_ADMIN');
  const dialog = await advanceClientWizard(page, 'Release QA Retry Client');
  const serviceCommand = '**/rest/v1/rpc/aitask_execute_service_command';
  await page.route(serviceCommand, route => route.abort('failed'), { times: 1 });
  await dialog.getByRole('button', { name: 'Save draft plan' }).click();
  await expect(dialog.getByRole('alert')).toContainText(/unable|failed|network|retry|save/i);
  await page.unroute(serviceCommand);
  await dialog.getByRole('button', { name: 'Retry save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Release QA Retry Client' })).toBeVisible();

  await page.goto('/clients');
  await expect(page.getByText('Release QA Retry Client', { exact: true })).toHaveCount(1);
});

test('a revoked Staff task capability is rejected by the server command boundary', async ({ browser }) => {
  const adminContext = await browser.newContext();
  const staffContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  const staffPage = await staffContext.newPage();

  try {
    await signIn(adminPage, 'SUPER_ADMIN');
    await signIn(staffPage, 'OPERATION');
    const adminToken = await accessToken(adminPage);
    const staffToken = await accessToken(staffPage);
    const staffMemberId = 'release-qa-operation';
    const originalVersion = await stagingMemberVersion(adminPage, adminToken, staffMemberId);
    const permissionChangeId = await adminPage.evaluate(() => crypto.randomUUID());

    const revoked = await rpc(adminPage, adminToken, 'aitask_update_member_permissions', {
      p_workspace_id: 'aitask-main',
      p_command_id: permissionChangeId,
      p_member_id: staffMemberId,
      // Keep workspace access but deliberately exclude Staff's createTasks default.
      p_permissions: {
        viewDashboard: true,
        viewTasks: true,
        viewCalendar: true,
        viewProjects: true,
        viewDeliveryTracker: true,
        viewReports: true,
        viewSettings: true,
        viewAssignedServiceClients: true,
      },
      p_expected_version: originalVersion,
    });
    expect(revoked.status).toBe(200);
    expect(revoked.body).toMatchObject({ ok: true });

    const probeTaskId = `TASK-release-qa-revoked-${await staffPage.evaluate(() => crypto.randomUUID())}`;
    const rejected = await rpc(staffPage, staffToken, 'aitask_execute_command', {
      p_workspace_id: 'aitask-main',
      p_command_id: await staffPage.evaluate(() => crypto.randomUUID()),
      p_command_type: 'task.create',
      p_expected_workspace_version: null,
      p_operations: [{
        kind: 'entity',
        action: 'insert',
        entityType: 'task',
        entityId: probeTaskId,
        expectedVersion: 0,
        data: {
          id: probeTaskId,
          title: 'Release QA revoked capability probe',
          clientName: fixture.clientName,
          department: 'Operation',
          assignedTo: staffMemberId,
          createdBy: staffMemberId,
          status: 'Pending',
          visibility: 'internal',
        },
      }],
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({ ok: false, code: 'FORBIDDEN' });

    const restore = await rpc(adminPage, adminToken, 'aitask_update_member_permissions', {
      p_workspace_id: 'aitask-main',
      p_command_id: await adminPage.evaluate(() => crypto.randomUUID()),
      p_member_id: staffMemberId,
      p_permissions: null,
      p_expected_version: Number(revoked.body.member?.version),
    });
    expect(restore.status).toBe(200);
    expect(restore.body).toMatchObject({ ok: true });
  } finally {
    await Promise.all([adminContext.close(), staffContext.close()]);
  }
});

test('a real hosted password setup updates Auth and finalizes the member account', async ({ page }) => {
  const email = required('STAGING_QA_PASSWORD_SETUP_EMAIL');
  const initialPassword = required('STAGING_QA_PASSWORD_SETUP_PASSWORD');
  const newPassword = required('STAGING_QA_PASSWORD_SETUP_NEW_PASSWORD');

  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(initialPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(url => !/\/login$/.test(url.pathname));

  await page.goto('/account/password?type=invite');
  await expect(page.getByRole('heading', { name: 'Choose your password' })).toBeVisible();
  await page.getByLabel('New password').fill(newPassword);
  await page.getByLabel('Confirm password').fill(`${newPassword}-mismatch`);
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(page.getByRole('alert')).toHaveText('Passwords do not match.');

  await page.getByLabel('Confirm password').fill(newPassword);
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(page.getByRole('heading', { name: 'Password ready' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue to AiTask' }).click();
  await expect(page).not.toHaveURL(/\/settings$/);

  await page.getByRole('button', { name: 'Logout' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(newPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(url => !/\/(?:login|settings)$/.test(url.pathname));
  await expect(page.locator('main')).toBeVisible();
});
