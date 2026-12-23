import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The four gaps from the 22 Dec 2026 review.
const signIn = async (page: Page, pick: 'client' | 'pm' | 'staff') => {
  await page.goto('/login');
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  await page.evaluate(async role => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    const user = role === 'client' ? state.users.find(item => item.role === 'Client' && item.companyName === 'UrbanEats')
      : role === 'pm' ? state.users.find(item => item.role === 'Project Manager' && item.id !== 'u-boss' && !item.isSuperAdmin)
        : state.users.find(item => item.id === 'u-staff-demo-local');
    if (!user) throw new Error(`no ${role} account`);
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${user.id}`, 'acknowledged');
    useStore.setState({ currentUser: { ...user, mustResetPassword: false } });
  }, pick);
};

const shareFiles = async (page: Page) => page.evaluate(async () => {
  const { useStore } = await import('/src/store/index.ts');
  const file = (id: string, path: string, fileName: string, mimeType: string) => ({ id, bucket: 'local-service-demo', path, fileName, mimeType, sizeBytes: 100, uploadedBy: 'u-operation-demo-local', uploadedAt: '2026-01-01T00:00:00Z' });
  const id = 'demo-service-task-urban-client-approval';
  useStore.setState({ tasks: useStore.getState().tasks.map(task => task.id === id ? {
    ...task, status: 'Completed' as const, isCompleted: true, clientApprovalStatus: 'Pending' as const,
    outputAttachments: [file('image', '/pwa-512x512.png', 'menu.png', 'image/png'), file('video', '/sample.mp4', 'promo.mp4', 'video/mp4')],
  } : task) });
  return id;
});

test('a client previews files, marks a spot and a moment, and sends both as one request', async ({ page }) => {
  await page.route('**/sample.mp4', route => route.fulfill({ contentType: 'video/mp4', body: readFileSync('e2e/fixtures/sample.mp4') }));
  await signIn(page, 'client');
  const id = await shareFiles(page);
  await page.goto(`/clients?taskId=${id}`);
  await shareFiles(page);
  const sheet = page.getByRole('dialog', { name: 'Delivery details' });
  await sheet.getByRole('button', { name: 'menu.png Preview' }).click();
  const image = page.getByRole('dialog', { name: 'menu.png' });
  const surface = image.getByRole('button', { name: 'Mark a spot on the image' });
  const box = (await surface.boundingBox())!;
  await surface.click({ position: { x: box.width * 0.25, y: box.height * 0.75 } });
  await image.getByLabel('What should change here?').fill('Bigger price');
  await image.getByRole('button', { name: 'Add to my note' }).click();
  await expect(image.getByRole('list', { name: 'Marks on this file' })).toContainText('Bigger price');
  await image.getByRole('button', { name: 'Close preview' }).click();

  await sheet.getByRole('button', { name: 'promo.mp4 Preview' }).click();
  const film = page.getByRole('dialog', { name: 'promo.mp4' });
  await expect.poll(() => film.locator('video').evaluate((node: HTMLVideoElement) => node.readyState)).toBeGreaterThan(0);
  await film.locator('video').evaluate((node: HTMLVideoElement) => { node.currentTime = 2; });
  await film.getByRole('button', { name: 'Mark this moment' }).click();
  await film.getByLabel('What should change at 0:02?').fill('Cut this scene');
  await film.getByRole('button', { name: 'Add to my note' }).click();
  await film.getByRole('button', { name: 'Close preview' }).click();

  const note = sheet.getByLabel('Decision note');
  await expect(note).toHaveValue(/^\[menu\.png @ 2[456]%,7[456]%\] Bigger price\n\[promo\.mp4 @ 0:02\] Cut this scene$/);
  await sheet.getByRole('button', { name: 'Request changes' }).click();
  await expect.poll(() => page.evaluate(async taskId => {
    const { useStore } = await import('/src/store/index.ts');
    return useStore.getState().tasks.find(task => task.id === taskId)?.approvalHistory?.at(-1)?.note;
  }, id)).toContain('[promo.mp4 @ 0:02] Cut this scene');
});

test('a client sees their own deliveries page with the same progress as Home', async ({ page }) => {
  await signIn(page, 'client');
  await page.goto('/');
  const home = await page.getByRole('progressbar').first().getAttribute('aria-valuenow');
  await page.getByRole('link', { name: 'Deliveries', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Deliveries', level: 1 })).toBeVisible();
  const month = page.getByRole('region', { name: 'This month', exact: true });
  await expect(month.getByRole('progressbar')).toHaveAttribute('aria-valuenow', home!);
  await expect(page.getByText(/(?:clients?|companies) shown|All companies/)).toHaveCount(0);
});

test('a PM marks a finished delivery as delivered without leaving Manage work', async ({ page }) => {
  await signIn(page, 'pm');
  await page.goto('/manage');
  const title = await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    const pm = state.currentUser!;
    const target = state.deliverables.find(item => item.id === 'demo-service-deliverable-urban-video-2')!;
    useStore.setState({
      clients: state.clients.map(client => client.id === target.clientId ? { ...client, createdBy: pm.id } : client),
      projects: state.projects.map(project => project.clientName === target.clientName ? { ...project, createdBy: pm.id, projectManagerId: pm.id } : project),
      tasks: state.tasks.filter(task => task.deliverableId !== target.id),
      serviceCycles: state.serviceCycles.map(cycle => cycle.id === target.cycleId ? { ...cycle, serviceItems: cycle.serviceItems.map(item => ({ ...item, workflow: undefined })) } : cycle),
      deliverables: state.deliverables.map(item => item.id === target.id ? { ...item, taskIds: [], status: 'Ready' as const } : item),
    });
    return target.title!;
  });
  const panel = page.locator('#ready-to-deliver');
  await expect(panel).toContainText(title);
  await panel.getByRole('listitem').filter({ hasText: title }).getByRole('button').click();
  await expect(panel.getByText(title)).toHaveCount(0);
  await expect(page).toHaveURL(/\/manage/);
  expect(await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    return useStore.getState().deliverables.find(item => item.id === 'demo-service-deliverable-urban-video-2')?.status;
  })).toBe('Delivered');
});

test('Staff who asked for help see the task under Waiting, not as the next thing to do', async ({ page }) => {
  await signIn(page, 'staff');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    const template = state.tasks.find(task => task.assignedTo === 'u-staff-demo-local')!;
    const base = { ...template, predecessorTaskIds: [], dependencies: [], workflowStepId: undefined, workflowStepKind: undefined, deliverableId: undefined, generatedFromDeliverable: false, status: 'In Progress' as const, isCompleted: false, revisionCount: 0, createdBy: 'u-admin' };
    useStore.setState({ tasks: [
      { ...base, id: 'stuck', title: 'Stuck edit', dueDate: '2026-01-01', workState: { blocker: { reason: 'Need the footage', openedBy: 'u-staff-demo-local', openedAt: '2026-01-01T00:00:00Z' } } },
      { ...base, id: 'free', title: 'Free edit', dueDate: '2027-12-01' },
    ] });
  });
  await page.goto('/');
  await expect(page.getByText('Do this next')).toBeVisible();
  await expect(page.locator('#staff-focus-title')).toHaveText('Free edit');
  await page.getByRole('tab', { name: /^Waiting/ }).click();
  await expect(page.getByRole('tabpanel').filter({ hasText: 'Stuck edit' }).first()).toBeVisible();
});
