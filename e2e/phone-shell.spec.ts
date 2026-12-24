import { expect, test, type Page } from '@playwright/test';

const signIn = async (page: Page) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Use Project Manager Demo' }).click();
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  // The demo account is first asked to replace its password.
  await page.getByRole('button', { name: 'Continue for now' }).click();
  // Then the release notice opens once for each account.
  const notice = page.getByRole('button', { name: 'Happy working' });
  await notice.click();
  await expect(notice).toBeHidden();
};

test.use({
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
});

test('a phone held sideways keeps the phone menu, and every link can be reached', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/manage');
  await expect(page.getByRole('navigation', { name: 'Mobile navigation' })).toBeVisible();
  await page.getByRole('button', { name: 'Open more destinations' }).click();
  const menu = page.getByRole('navigation', { name: 'Primary navigation' });
  const help = menu.getByRole('link', { name: 'Help' });
  await help.scrollIntoViewIfNeeded();
  await help.click();
  await expect(page).toHaveURL(/\/help/);

  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(page.getByRole('navigation', { name: 'Mobile navigation' })).toBeHidden();
  await expect(menu).toBeVisible();
});

test('the phone menu explains how to add AiTask to the Home Screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.goto('/manage');
  await page.getByRole('button', { name: 'Open more destinations' }).click();
  await page.getByRole('button', { name: 'Add to Home Screen' }).click();
  const guide = page.getByRole('dialog', { name: 'Add AiTask to your Home Screen' });
  await expect(guide.getByRole('listitem')).toHaveCount(3);
  await guide.getByRole('button', { name: 'Close' }).last().click();
  await expect(guide).toBeHidden();
});

test('company deliverables start folded on a phone and open on a tap', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.goto('/clients/demo-service-client-urban');
  const open = page.getByRole('button', { name: 'Show details: UrbanEats short video 1' });
  await expect(page.getByRole('link', { name: 'Content Idea' })).toBeHidden();
  await open.click();
  await expect(page.getByRole('link', { name: 'Content Idea' })).toBeVisible();
});
