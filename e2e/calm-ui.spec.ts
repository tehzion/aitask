import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';

// Visual references capture the settled layout, independent of entry motion.
test.use({ reducedMotion: 'reduce' });

const settledPageStylePath = fileURLToPath(new URL('./visual-reference.css', import.meta.url));

const routes = [
  { path: '/', heading: 'Manage work' },
  { path: '/projects', heading: 'Companies' },
  { path: '/clients', heading: 'Delivery tracker' },
  { path: '/tasks', heading: 'All work' },
  { path: '/clients/demo-service-client-urban', heading: 'UrbanEats' },
  { path: '/settings', heading: /Settings|Account Setup/ },
] as const;

const openDemoWorkspace = async (page: import('@playwright/test').Page) => {
  await page.clock.install({ time: new Date('2026-08-16T00:00:00.000Z') });
  await page.goto('/login');
  await page.getByRole('button', { name: 'Use Project Manager Demo' }).click();
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(url => ['/', '/manage', '/tasks', '/settings'].includes(url.pathname));
  if (/\/settings$/.test(page.url())) {
    await page.getByRole('button', { name: 'Continue for now' }).click();
  }
  const releaseNotice = page.getByRole('dialog', { name: 'Clearer words for plans and months' });
  await expect(releaseNotice).toBeVisible();
  await releaseNotice.getByRole('button', { name: 'Happy working' }).click();
  await expect(page.getByRole('heading', { name: 'Manage work', level: 1 })).toBeVisible();
  // Keep the visual fixture's two known UrbanEats invoices in the collections panel.
  await page.evaluate(async()=>{
    const {useStore} = await import('/src/store/index.ts');
    const {cyclePaymentSummary} = await import('/src/lib/cyclePayments.ts');
    const state = useStore.getState();
    const reviews = state.serviceCycles.filter(c=>c.clientId==='demo-service-client-urban').map(c=>{
      const summary = cyclePaymentSummary(c,state.servicePricingSnapshots,state.serviceCyclePayments);
      return {cycle_id:c.id, client_id:c.clientId, revision:1, gross_minor:summary.total, credit_minor:0,
        decision:'verified',invoice_no:c.id,issued_on:c.periodStart,due_on:c.periodEnd,receipts:{}};
    });
    localStorage.setItem(JSON.stringify(['aitask_invoice_reviews',false,state.currentUser!.id]),JSON.stringify(reviews));
  });
};

const setTheme = async (page: import('@playwright/test').Page, theme: 'Light' | 'Dark') => {
  await page.getByRole('button', { name: 'Appearance settings' }).click();
  await page.getByRole('menuitemradio', { name: theme }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme.toLowerCase());
};

const expectNoHorizontalOverflow = async (page: import('@playwright/test').Page, context: string) => {
  await expect.poll(
    () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    { message: `${context} should not overflow horizontally` },
  ).toBe(true);
};

// Visual references are committed per platform: macOS ones from the locally
// installed Chrome, and Linux ones captured on the CI runner image (Playwright's
// bundled Chromium). Other platforms skip the pixel comparison, since their font
// rasterisation would differ. Every run still exercises each route, theme,
// viewport, semantic heading, overflow check and the Projects accessibility scan.
// To refresh the Linux references after an intentional UI change, run the
// two visual specs with --update-snapshots on the CI runner (see the PR that
// introduced them) and commit the *-linux.png files.
const hasCommittedVisualBaseline = process.platform === 'darwin' || process.platform === 'linux';

test('core operations screens keep their semantic layout in light and dark modes', async ({ page }) => {
  test.setTimeout(180_000);
  await openDemoWorkspace(page);

  const viewports = [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ] as const;

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);

    for (const theme of ['Light', 'Dark'] as const) {
      await setTheme(page, theme);
      const expectedCanvas = theme === 'Dark' ? 'rgb(21, 22, 23)' : 'rgb(248, 247, 244)';
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(expectedCanvas);

      for (const route of routes) {
        await page.goto(route.path);
        await expect(page.getByRole('heading', { name: route.heading, level: 1 })).toBeVisible();
        await expectNoHorizontalOverflow(page, `${viewport.name} ${theme} ${route.path}`);
        const pageName = route.path === '/'
          ? 'dashboard'
          : route.path.slice(1).replaceAll('/', '-');
        if (hasCommittedVisualBaseline) {
          await expect(page).toHaveScreenshot(`calm-${pageName}-${viewport.name}-${theme.toLowerCase()}.png`, {
            animations: 'disabled',
            stylePath: settledPageStylePath,
            caret: 'hide',
            maxDiffPixelRatio: 0.01,
            scale: 'css',
          });
        }
      }

      await page.goto('/projects');
      await expect(page.locator('main')).toBeVisible({ timeout: 15000 });
      const axeResults = await new AxeBuilder({ page }).include('main').analyze();
      expect(axeResults.violations, `${viewport.name} ${theme} Projects: ${axeResults.violations.map(item => item.id).join(', ')}`).toEqual([]);

    }
  }

  await page.goto('/clients');
  await page.getByRole('button', { name: '切换为中文' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await expectNoHorizontalOverflow(page, 'Simplified Chinese Delivery tracker');
  for (const name of ['周', '月', '全部工作']) {
    await expect(page.locator('main').getByRole('tab', { name, exact: true })).toBeVisible();
  }
  if (hasCommittedVisualBaseline) {
    await expect(page).toHaveScreenshot('calm-clients-mobile-dark-zh.png', {
      animations: 'disabled',
      stylePath: settledPageStylePath,
      caret: 'hide',
      maxDiffPixelRatio: 0.01,
      scale: 'css',
    });
  }
  await page.getByRole('button', { name: 'Switch to English' }).click();
});
