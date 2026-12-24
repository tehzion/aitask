import { expect, test, type Page } from '@playwright/test';

const openAs = async (page: Page, name: string) => {
  await page.goto('/login');
  await page.waitForSelector('form input');
  await page.evaluate(async who => {
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const { RELEASE_NOTICE_ID } = await import('/src/lib/releaseNotice.ts');
    const user = useStore.getState().users.find(item => item.name === who)!;
    enablePasswordResetBypass(user.id);
    localStorage.setItem(`aitask:release-notice:${RELEASE_NOTICE_ID}:${user.id}`, 'acknowledged');
    useStore.setState({ currentUser: { ...user, mustResetPassword: false } });
  }, name);
};

test('a page opened without a connection says so, keeps the menu, and opens when back online', async ({ page, context }) => {
  await openAs(page, 'Boss Koo');
  await page.goto('/');
  // Pages are fetched ahead of a click, so make this one fail as it does offline.
  await page.route('**/src/pages/Reports.tsx*', route => route.abort());
  const menu = page.getByRole('link', { name: 'Reports' }).first();
  await expect(menu).toBeVisible();
  // The dashboard itself must be complete before the connection goes.
  await expect(page.locator('#main-content').getByText('Waiting for you')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await context.setOffline(true);
  await menu.click();
  const main = page.locator('#main-content');
  await expect(main.getByRole('heading', { name: 'You are offline' })).toBeVisible();
  await expect(page.getByText('Unexpected Application Error')).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Reload AiTask' })).toHaveCount(0);
  // The menu still works for a page that is already loaded.
  await page.getByRole('link', { name: 'Dashboard' }).first().click();
  await expect(main.getByRole('heading', { name: 'You are offline' })).toHaveCount(0);
  await menu.click();
  await expect(main.getByRole('heading', { name: 'You are offline' })).toBeVisible();
  await page.unroute('**/src/pages/Reports.tsx*');
  await context.setOffline(false);
  await expect(main.getByRole('heading', { name: 'Reports', exact: true })).toBeVisible({ timeout: 20_000 });
});

test('pressing Start work twice quickly starts the task and does not hand it in', async ({ page }) => {
  await openAs(page, 'Staff Demo');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { tasks } = useStore.getState();
    const base = tasks.find(task => !task.isCompleted)!;
    useStore.setState({ tasks: [...tasks, { ...base, id: 'double-press', title: 'Double press', status: 'Pending', assignedTo: 'u-staff-demo-local',
      attachmentLink: 'https://example.com/work', workflowStepId: undefined, deliverableId: undefined, predecessorTaskIds: [] }] });
  });
  await page.goto('/tasks?taskId=double-press');
  await page.getByRole('button', { name: 'Start work' }).dblclick();
  await expect(page.getByRole('button', { name: /review/i }).last()).toBeVisible();
  await page.waitForTimeout(300);
  expect(await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    return useStore.getState().tasks.find(task => task.id === 'double-press')?.status;
  })).toBe('In Progress');
});
