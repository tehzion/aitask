import { expect, test, type Page } from '@playwright/test';

/** Opens the local demo as one person, past the first-visit messages. */
const openAs = async (page: Page, name: string, size: 'phone' | 'desktop' = 'phone', locale: 'en' | 'zh' = 'en') => {
  await page.setViewportSize(size === 'phone' ? { width: 390, height: 844 } : { width: 1280, height: 800 });
  await page.goto('/login');
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  await page.evaluate(async ([who, language]) => {
    localStorage.setItem('aitask:locale', language);
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const { RELEASE_NOTICE_ID } = await import('/src/lib/releaseNotice.ts');
    const user = useStore.getState().users.find(item => item.name === who)!;
    enablePasswordResetBypass(user.id);
    localStorage.setItem(`aitask:release-notice:${RELEASE_NOTICE_ID}:${user.id}`, 'acknowledged');
    useStore.setState({ currentUser: { ...user, mustResetPassword: false } });
  }, [name, locale]);
};

/** Copies one open task many times, so lists are as long as they are in a busy agency. */
const addTasks = (page: Page, count: number, change: Record<string, unknown>) => page.evaluate(async ([total, patch]) => {
  const { useStore } = await import('/src/store/index.ts');
  const { tasks } = useStore.getState();
  const base = tasks.find(task => !task.isCompleted)!;
  useStore.setState({ tasks: [...tasks, ...Array.from({ length: total as number }, (_, index) => ({
    ...base, id: `rx-${index}`, title: `Role check ${index + 1}`, workflowStepId: undefined, dependsOnTaskIds: [], ...(patch as object),
  }))] });
}, [count, change] as const);

test('the full task window scrolls on a phone and shows that a link was saved', async ({ page }) => {
  await openAs(page, 'Staff Demo');
  await addTasks(page, 1, { assignedTo: 'u-staff-demo-local', status: 'In Progress' });
  await page.goto('/tasks?taskId=rx-0');
  await page.getByRole('button', { name: 'Edit task' }).click();
  const close = page.getByRole('button', { name: 'Close Role check 1' });
  await expect(close).toBeInViewport();
  const link = page.getByLabel('Attachment URL');
  await link.scrollIntoViewIfNeeded();
  await expect(link).toBeInViewport();
  await link.fill('https://drive.google.com/file/d/example');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Output link updated.')).toBeInViewport();
  await expect(close).toBeInViewport();
});

test('a link to a Manage work list lands on that list every time', async ({ page }) => {
  await openAs(page, 'Boss Koo');
  await addTasks(page, 12, { status: 'Waiting Approval', dueDate: '' });
  await page.goto('/');
  const stages = page.getByRole('tablist', { name: 'Work by stage' });
  for (let visit = 0; visit < 2; visit += 1) {
    await page.getByRole('link', { name: /Tasks for you to review or close/ }).click();
    await expect(stages).toBeInViewport();
    await expect.poll(async () => (await stages.boundingBox())!.y).toBeLessThan(200);
    await page.goBack();
  }
  await page.goto('/manage');
  await page.getByRole('link', { name: /without a due date/ }).click();
  await expect.poll(async () => (await stages.boundingBox())!.y).toBeLessThan(200);
  // Choosing another tab leaves the page where it is.
  const before = await page.locator('#main-content').evaluate(main => main.scrollTop);
  await stages.getByRole('tab', { name: /^Active/ }).click();
  expect(await page.locator('#main-content').evaluate(main => main.scrollTop)).toBe(before);
});

for (const locale of ['en', 'zh'] as const) {
  test(`the task and workload tables show every column on a laptop (${locale})`, async ({ page }) => {
    await openAs(page, 'Boss Koo', 'desktop', locale);
    await addTasks(page, 3, { title: 'Chinese New Year family reunion dinner campaign key visual with bilingual captions and 3 size variations', status: 'Waiting Approval' });
    for (const path of ['/tasks', '/?tab=workload']) {
      await page.goto(path);
      const table = page.locator('#main-content table:visible').first();
      await expect(table).toBeVisible();
      expect(await table.evaluate(element => element.scrollWidth - element.parentElement!.clientWidth), path).toBeLessThanOrEqual(0);
    }
  });
}

test('sending work back asks what to fix, and cancelling a task asks first', async ({ page }) => {
  await openAs(page, 'Boss Koo');
  await addTasks(page, 1, { assignedTo: 'u-staff-demo-local', department: 'Designer', status: 'Waiting Approval', workState: { reviewRequestedAt: new Date().toISOString() } });
  await page.goto('/tasks?taskId=rx-0');
  const status = () => page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().tasks.find(task => task.id === 'rx-0')!.status);
  const panel = page.getByRole('dialog', { name: 'Role check 1' });
  await panel.getByRole('button', { name: 'Request revision' }).click();
  const note = panel.getByLabel('Revision note (optional)');
  await expect(note).toBeFocused();
  expect(await status()).toBe('Waiting Approval');
  await note.fill('The logo is too small.');
  await panel.getByRole('button', { name: 'Send back' }).click();
  await expect.poll(status).toBe('In Progress');
  await expect(panel.getByText('The logo is too small.').first()).toBeAttached();

  // The list of statuses shows for a status with no usual next step.
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({ tasks: useStore.getState().tasks.map(task => task.id === 'rx-0' ? { ...task, status: 'QA review' } : task) });
  });
  await panel.getByRole('button', { name: 'Cancel task' }).click();
  const question = page.getByRole('dialog', { name: 'Cancel this task?' });
  await question.getByRole('button', { name: 'Keep task' }).click();
  expect(await status()).toBe('QA review');
  await panel.getByRole('button', { name: 'Cancel task' }).click();
  await question.getByRole('button', { name: 'Cancel task' }).click();
  await expect.poll(status).toBe('Cancelled');
});
