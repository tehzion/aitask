import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('Account reports include assigned work and exclude other departments', async ({ page }) => {
  // Pin the clock so the four weeks are always the same.
  await page.clock.install({ time: new Date('2026-11-18T04:00:00Z') });
  await page.goto('/login');
  await page.getByLabel('Email or username').fill('Account Demo');
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(url => !/\/login$/.test(url.pathname));
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const account = useStore.getState().users.find(user => user.name === 'Account Demo');
    if (!account) throw new Error('Expected Account demo user');
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${account.id}`, 'acknowledged');
  });
  await page.goto('/reports');
  const reportHeading = page.getByRole('heading', { name: 'Reports', exact: true });
  await expect(reportHeading).toBeVisible();

  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    const account = state.users.find(user => user.name === 'Account Demo');
    const production = state.users.find(user => user.name === 'Staff Demo');
    if (!account || !production) throw new Error('Expected Account and Staff demo users');
    const today = new Date();
    const dueDate = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
    const common = {
      clientName: 'Report QA Client',
      projectName: 'Report QA Project',
      serviceType: 'Reporting',
      description: 'Deterministic report scope test.',
      createdBy: 'u-boss',
      startDate: dueDate,
      dueDate,
      priority: 'Medium' as const,
      completionPercentage: 0,
      isCompleted: false,
      revisionCount: 0,
      clientApprovalStatus: 'Pending' as const,
      isRecurring: false,
      comments: [],
      approvalHistory: [],
      updatedAt: today.toISOString(),
    };
    useStore.setState({
      tasks: [
        {
          ...common,
          id: 'report-account-assigned',
          title: 'Account assigned report task',
          department: 'Account & Finance' as const,
          assignedTo: account.id,
          status: 'Pending',
        },
        {
          ...common,
          id: 'report-production-foreign',
          title: 'Production task must stay out of Account reports',
          department: 'Video Editor' as const,
          assignedTo: production.id,
          status: 'Completed',
          completionPercentage: 100,
          isCompleted: true,
          completedAt: today.toISOString(),
        },
      ],
      currentUser: { ...account, mustResetPassword: false },
    });
  });

  await expect(reportHeading.locator('..').getByText('Internal workspace', { exact: false })).toBeVisible();
  const figures = page.locator('dl[aria-label="Last 4 weeks"]');
  await expect(figures.getByText('Due', { exact: true }).locator('..')).toContainText('1');
  await expect(figures.getByText('Still late', { exact: true }).locator('..')).toContainText('0');

  // One department needs no department table; its week lists the task.
  // The first-visit guide can sit over the row, so use the keyboard.
  await page.getByRole('region', { name: 'Week by week' }).getByRole('button').press('Enter');
  await expect(page.getByRole('link', { name: 'Account assigned report task' })).toBeVisible();
  await expect(page.getByText('Production task must stay out of Account reports')).toHaveCount(0);

  const desktopA11y = await new AxeBuilder({ page }).include('main').analyze();
  expect(desktopA11y.violations, desktopA11y.violations.map(item => item.id).join(', ')).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: 'Reports', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.getByRole('table').first()).toBeVisible();
  const mobileA11y = await new AxeBuilder({ page }).include('main').analyze();
  expect(mobileA11y.violations, mobileA11y.violations.map(item => item.id).join(', ')).toEqual([]);
});
