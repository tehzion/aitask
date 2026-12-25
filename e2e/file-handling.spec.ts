import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/** One task with a delivery, seen by its worker or its client. Storage itself is replaced by a stand-in. */
const open = async (page: Page, role: 'Staff' | 'Client', locale = 'en') => {
  await page.route('**/src/lib/taskOutputUpload.ts*', route => route.fulfill({ contentType: 'application/javascript', body: `
    import { useStore } from '/src/store/index.ts';
    const set = (id, change) => useStore.setState({ tasks: useStore.getState().tasks.map(task => task.id === id ? { ...task, outputAttachments: change(task.outputAttachments || []) } : task) });
    export const saveTaskOutputFile = async (task, file) => {
      (globalThis.__sent ||= []).push(file.name);
      if (file.name === 'second.png' && !globalThis.__failed) { globalThis.__failed = true; return { ok: false, error: 'The file could not be uploaded.' }; }
      set(task.id, files => [...files, { id: file.name, bucket: 'client-service-files', path: 'aitask-main/file-company/file-month/' + file.name, fileName: file.name, mimeType: file.type, sizeBytes: file.size, uploadedBy: 'file-user', uploadedAt: '2026-12-20T02:00:00.000Z' }]);
      return { ok: true };
    };
    export const removeTaskOutputFile = async (task, attachment) => { set(task.id, files => files.filter(file => file.path !== attachment.path)); return { ok: true }; };
  ` }));
  await page.goto('/login');
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  await page.evaluate(async ({ role, locale }) => {
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const state = useStore.getState();
    const base = state.users.find(user => user.name === 'Staff Demo')!;
    const user = { ...base, id: 'file-user', name: 'File user', role, departments: [role === 'Client' ? 'Client' : 'Designer'], department: role === 'Client' ? 'Client' as const : 'Designer' as const, companyName: role === 'Client' ? 'File Company' : undefined, customRoleId: undefined, customRoleName: undefined, permissions: undefined, isSuperAdmin: false, mustResetPassword: false };
    enablePasswordResetBypass(user.id);
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${user.id}`, 'acknowledged');
    localStorage.setItem('aitask:locale', locale);
    const file = { id: 'shared', bucket: 'client-service-files', path: 'aitask-main/file-company/file-month/shared.png', fileName: 'shared.png', mimeType: 'image/png', sizeBytes: 2048, uploadedBy: 'file-user', uploadedAt: '2026-12-18T02:00:00.000Z' };
    useStore.setState({
      currentUser: user, users: [user], rolePermissions: [], projects: [], notifications: [], clientPlans: [],
      clients: [{ id: 'file-company', clientName: 'File Company', createdBy: 'file-user', createdAt: '2026-10-01', updatedAt: '2026-10-01' }],
      deliverables: [{ id: 'file-output', clientId: 'file-company', clientName: 'File Company', cycleId: 'file-month', title: 'Banner', status: 'In Progress', taskIds: ['file-task'], attachments: [] } as never],
      tasks: [{ ...state.tasks[0], generatedFromDeliverable: false, workflowStepId: undefined, workflowStepKind: undefined, internalReview: undefined, predecessorTaskIds: [], id: 'file-task', title: 'File banner', clientId: 'file-company', clientName: 'File Company', projectId: undefined, deliverableId: 'file-output', serviceCycleId: 'file-month', department: 'Designer', assignedTo: 'file-user', assignedBy: 'file-user', createdBy: 'file-user', attachmentLink: undefined, outputAttachments: role === 'Client' ? [file] : [], status: role === 'Client' ? 'Approved' : 'In Progress', isCompleted: false, clientApprovalStatus: 'Pending', visibility: 'client-visible' }],
    });
  }, { role, locale });
  await page.goto('/tasks?taskId=file-task');
  await expect(page.getByRole('dialog').first()).toBeVisible();
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({ backend: { ...useStore.getState().backend, mode: 'supabase', hasLocalChanges: false } });
  });
};

const png = (name: string) => ({ name, mimeType: 'image/png', buffer: Buffer.from('\x89PNG\r\n\x1a\n picture', 'latin1') });
const sent = (page: Page) => page.evaluate(() => Reflect.get(globalThis, '__sent') || []);

for (const phone of [false, true]) {
  test(`${phone ? 'phone' : 'desktop'}: several files upload in turn, a retry sends only what is left, and a wrong file can be removed`, async ({ page }, testInfo) => {
    await page.setViewportSize(phone ? { width: 375, height: 812 } : { width: 1280, height: 900 });
    await open(page, 'Staff');
    const section = page.getByRole('region', { name: 'Upload output', exact: true });
    await section.locator('input[type=file]').setInputFiles([png('first.png'), png('second.png'), png('third.png')]);
    await expect(section.getByRole('alert')).toContainText('The file could not be uploaded.');
    await expect(section.getByRole('button', { name: 'Cancel upload' })).toBeVisible();
    await section.getByRole('button', { name: 'Retry output save' }).click();
    await expect(section.getByText('2 output files saved for review.')).toBeVisible();
    expect(await sent(page)).toEqual(['first.png', 'second.png', 'second.png', 'third.png']);

    const files = page.getByRole('region', { name: 'Output files', exact: true });
    await expect(files.getByRole('button', { name: /Preview/ })).toHaveCount(3);
    const box = await files.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(phone ? 375 : 1280);
    const axe = await new AxeBuilder({ page }).include('section[aria-label="Output files"]').include('section[aria-label="Upload output"]').analyze();
    expect(axe.violations).toEqual([]);
    await files.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('files.png') });

    await files.getByRole('button', { name: 'Remove second.png', exact: true }).click();
    await page.getByRole('dialog', { name: 'Remove this file?' }).getByRole('button', { name: 'Remove file', exact: true }).click();
    await expect(files.getByText('second.png')).toHaveCount(0);
    await expect(files.getByText('first.png')).toBeVisible();
    await expect(section.getByText('File removed from this task.')).toBeVisible();
  });
}

test('a file that can never be accepted is explained at once and leaves nothing to retry', async ({ page }) => {
  await open(page, 'Staff');
  const section = page.getByRole('region', { name: 'Upload output', exact: true });
  const input = section.locator('input[type=file]');
  await input.setInputFiles([png('good.png'), { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('\x00\x00\x00\x18ftypheic', 'latin1') }]);
  await expect(section.getByRole('alert')).toContainText('photo.jpg: This iPhone photo format (HEIC) cannot be shown to everyone.');
  await input.setInputFiles({ name: 'empty.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) });
  await expect(section.getByRole('alert')).toContainText('empty.pdf: This file is empty.');
  await expect(section.getByRole('button', { name: 'Retry output save' })).toHaveCount(0);
  expect(await sent(page)).toEqual([]);
  await input.setInputFiles(png('good.png'));
  await expect(section.getByText('Output file saved for review.')).toBeVisible();
  await expect(section.getByRole('alert')).toHaveCount(0);
});

test('the file panel reads naturally in Chinese', async ({ page }) => {
  await open(page, 'Staff', 'zh');
  const section = page.getByRole('region', { name: '上传成果', exact: true });
  await expect(section).toContainText('每个最大 50 MB');
  await section.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') });
  await expect(section.getByRole('alert')).toContainText('只能上传 PDF、图片或视频');
});

test('a client can open and save a shared file but never upload or remove one', async ({ page }) => {
  await open(page, 'Client');
  const files = page.getByRole('region', { name: 'Output files', exact: true });
  await expect(files.getByRole('button', { name: /shared\.png.*Preview/ })).toBeVisible();
  await expect(files.getByRole('button', { name: 'shared.png Download', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(0);
  await expect(page.locator('input[type=file]')).toHaveCount(0);
});

for (const role of ['team', 'client'] as const) {
  test(`${role}: a file on a monthly update opens in the app and can be closed again`, async ({ page }) => {
    await page.goto('/login');
    await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
    await page.evaluate(async role => {
      const { useStore } = await import('/src/store/index.ts');
      const state = useStore.getState();
      const user = role === 'team' ? state.users.find(item => item.id === 'u-boss')! : state.users.find(item => item.role === 'Client' && item.companyName === 'UrbanEats')!;
      useStore.setState({ currentUser: { ...user, mustResetPassword: false } });
      localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${user.id}`, 'acknowledged');
    }, role);
    await page.goto('/clients/demo-service-client-urban');
    await page.getByRole('tab', { name: role === 'team' ? 'Activity / Files' : 'Files & updates' }).click();
    await page.evaluate(async () => {
      const { useStore } = await import('/src/store/index.ts');
      const picture = { id: 'demo-service-file-urban-cover', bucket: 'local-service-demo', path: '/pwa-512x512.png', fileName: 'cover.png', mimeType: 'image/png', sizeBytes: 14692, uploadedBy: 'u-boss', uploadedAt: '2026-12-20T02:00:00.000Z' };
      useStore.setState({ cycleComments: useStore.getState().cycleComments.map(item => item.attachments.length ? { ...item, attachments: [...item.attachments, picture] } : item) });
    });
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByRole('button', { name: / Download$/ }).first()).toBeVisible();
    await panel.getByRole('button', { name: /Preview$/ }).first().click();
    await expect(page.getByRole('dialog', { name: 'cover.png' }).getByRole('img', { name: 'cover.png' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mark a spot on the image' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Close preview' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}
