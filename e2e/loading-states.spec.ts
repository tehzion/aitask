import { expect, test, type Page } from '@playwright/test';

const signIn = async (page: Page) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Use Project Manager Demo' }).click();
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(url => url.pathname !== '/login');
  if (new URL(page.url()).pathname === '/settings') await page.getByRole('button', { name: 'Continue for now' }).click();
  await page.getByRole('button', { name: 'Happy working' }).click();
  await expect(page.getByRole('heading', { name: 'Manage work', level: 1 })).toBeVisible();
};

/** Hold one source file back until the returned function is called. */
const holdBack = async (page: Page, pattern: string) => {
  let release = () => undefined as void;
  const released = new Promise<void>(resolve => { release = resolve; });
  await page.route(pattern, async route => { await released; await route.continue(); });
  return release;
};

test('the first-load screen shows before any app code, then leaves nothing behind', async ({ page }) => {
  const release = await holdBack(page, '**/src/main.tsx*');
  await page.goto('/login', { waitUntil: 'commit' });
  await expect(page.locator('#boot').getByText('Loading AiTask...')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Reload' })).toBeHidden();
  await expect(page.locator('#root')).toHaveAttribute('aria-busy', 'true');
  release();
  await expect(page.getByRole('heading', { name: 'Sign in to AiTask' })).toBeVisible();
  await expect(page.locator('#boot')).toHaveCount(0);
  await expect(page.locator('#root')).not.toHaveAttribute('aria-busy', 'true');
});

test('a stuck first load offers a reload, in Chinese and with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await page.addInitScript(() => localStorage.setItem('aitask:locale', 'zh'));
  await holdBack(page, '**/src/main.tsx*');
  await page.goto('/login', { waitUntil: 'commit' });
  await expect(page.getByText('正在加载 AiTask…')).toBeVisible();
  await expect(page.locator('#boot')).toHaveCSS('background-color', 'rgb(21, 22, 23)');
  await expect(page.getByRole('link', { name: '重新加载' })).toBeVisible({ timeout: 11_000 });
  await expect(page.getByText('所需时间比平常长。')).toBeVisible();
  await expect(page.getByText('This is taking longer than usual.')).toBeHidden();
});

test('reloading a stuck private link keeps its secret part', async ({ page }) => {
  await holdBack(page, '**/src/main.tsx*');
  await page.goto('/client-link#example-link', { waitUntil: 'commit' });
  const reload = page.getByRole('link', { name: 'Reload' });
  await expect(reload).toBeVisible({ timeout: 11_000 });
  await page.evaluate(() => { document.documentElement.dataset.beforeReload = 'yes'; });
  await reload.click({ noWaitAfter: true });
  await expect(page.locator('html[data-before-reload]')).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe('#example-link');
});

test('changing page answers at once and keeps the menu while the page arrives', async ({ page }) => {
  await signIn(page);
  const release = await holdBack(page, '**/src/pages/Reports.tsx*');
  const menuItem = page.getByRole('link', { name: 'Reports', exact: true });
  await menuItem.click();
  const skeleton = page.locator('[data-page-skeleton="reports"]');
  await expect(skeleton.getByText('Loading…')).toBeAttached();
  await expect(menuItem).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('#boot')).toHaveCount(0);
  await expect(page.getByRole('main')).toBeFocused();
  await expect(skeleton.getByRole('button', { name: 'Reload' })).toBeVisible({ timeout: 11_000 });
  release();
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
  await expect(skeleton).toHaveCount(0);

  // A page already loaded opens without a placeholder.
  await page.getByRole('link', { name: 'Manage work', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Manage work', level: 1 })).toBeVisible();
  await menuItem.click();
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
});

test('a long save says so, and a working button keeps its width', async ({ page }) => {
  await signIn(page);
  const setSaving = (isSaving: boolean) => page.evaluate(async saving => {
    const path = '/src/store/index.ts';
    const { useStore } = await import(/* @vite-ignore */ path);
    useStore.setState((state: { backend: object }) => ({ backend: { ...state.backend, isSaving: saving } }));
  }, isSaving);
  const note = page.getByText('Still saving. This is taking longer than usual. Please keep this page open.');
  await setSaving(true);
  await expect(note).toBeHidden();
  await expect(note).toBeVisible({ timeout: 11_000 });
  await setSaving(false);
  await expect(note).toHaveCount(0);

  const widths = await page.evaluate(() => {
    const button = document.createElement('button');
    button.className = 'inline-flex justify-center px-4';
    button.textContent = 'Save all of these changes';
    document.querySelector('main')!.append(button);
    const before = button.offsetWidth;
    button.click();
    button.setAttribute('aria-busy', 'true');
    button.textContent = 'Saving…';
    return [before, button.offsetWidth];
  });
  expect(widths[1]).toBe(widths[0]);
});
