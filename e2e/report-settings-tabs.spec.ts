import { answerAppQuestion } from './appQuestion';
import { expect, test, type Page } from '@playwright/test';

const signIn = async (page: Page, name: string) => {
  await page.goto('/login');
  await page.getByLabel('Email or username').fill(name);
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(url => !/\/login$/.test(url.pathname));
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const user = useStore.getState().currentUser;
    if (!user) throw new Error('Expected a signed-in demo user');
    enablePasswordResetBypass(user.id);
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${user.id}`, 'acknowledged');
  });
  // Leave the password setup page, so the next address is a fresh page load.
  await page.goto('/');
  await expect(page.getByRole('main')).toBeVisible();
};

test('reports open on one tab, and each tab has its own address', async ({ page }) => {
  await signIn(page, 'Project Manager Demo');
  await page.goto('/reports');
  const tabs = page.getByRole('tablist', { name: 'Report views' });
  await expect(tabs.getByRole('tab')).toHaveText(['Last 4 weeks', 'Monthly', 'Quality', 'Operations', 'Billing & payments']);
  await expect(page.getByText('Finished on time', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Delivery quality' })).toBeHidden();

  await tabs.getByRole('tab', { name: 'Monthly' }).click();
  await expect(page).toHaveURL(/\/reports\?view=monthly$/);
  await expect(page.getByRole('heading', { name: 'Monthly operational report' })).toBeVisible();
  await expect(page.getByText('Finished on time', { exact: true })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('tab', { name: 'Monthly' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Monthly' }).press('ArrowRight');
  await expect(page.getByRole('region', { name: 'Delivery quality' })).toBeVisible();
  await page.getByRole('tab', { name: 'Quality' }).press('ArrowRight');
  await expect(page).toHaveURL(/\/reports\?view=operations$/);
  await expect(page.getByRole('tabpanel', { name: 'Operations' })).toBeVisible();
  await page.getByRole('tab', { name: 'Operations' }).press('ArrowRight');
  await expect(page).toHaveURL(/\/reports\?view=billing$/);
  await expect(page.getByRole('heading', { name: 'Monthly invoice summary' })).toBeVisible();
});

test('a report with nothing due says so instead of showing zeros', async ({ page }) => {
  await signIn(page, 'Project Manager Demo');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({ tasks: [] });
  });
  await page.goto('/reports');
  await expect(page.getByText('No work was due in these four weeks.')).toBeVisible();
  await expect(page.getByLabel('Last 4 weeks', { exact: true }).locator('dd')).toHaveCount(0);
});

test('settings keep an unfinished form while switching tabs', async ({ page }) => {
  await signIn(page, 'Boss Koo');
  await page.goto('/settings');
  await expect(page.getByRole('tablist', { name: 'Settings sections' }).getByRole('tab')).toHaveText(['Account', 'Services', 'Workspace']);
  await page.locator('#profile-name').fill('Unfinished name');
  await page.getByRole('tab', { name: 'Workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Application release' })).toBeVisible();
  await expect(page.locator('#profile-name')).toBeHidden();
  await page.getByRole('tab', { name: 'Account' }).click();
  await expect(page.locator('#profile-name')).toHaveValue('Unfinished name');

  // Leaving Settings still warns, and staying keeps the text.
  await page.getByRole('link', { name: 'Calendar', exact: true }).click();
  await answerAppQuestion(page, false, 'Leave with unsaved changes?');
  await expect(page.locator('#profile-name')).toHaveValue('Unfinished name');
});

test('a crash notification opens the crash reports in their tab', async ({ page }) => {
  await signIn(page, 'Boss Koo');
  await page.goto('/settings#crash-reports');
  await expect(page.getByRole('tab', { name: 'Workspace' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#crash-reports')).toHaveAttribute('open', '');
});

test('Staff see only their tabs', async ({ page }) => {
  await signIn(page, 'Staff Demo');
  await page.goto('/settings?view=services');
  await expect(page.getByRole('tab')).toHaveText(['Account', 'Workspace']);
  await expect(page.getByRole('tab', { name: 'Account' })).toHaveAttribute('aria-selected', 'true');
});

test('a client sees one settings page without tabs', async ({ page }) => {
  await signIn(page, 'UrbanEats Client Demo');
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Client Access' })).toBeVisible();
  await expect(page.getByRole('tablist')).toHaveCount(0);
});
