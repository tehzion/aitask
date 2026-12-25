import { expect, test } from '@playwright/test';

// Without a valid link the password page must fail safe.

test('the password page refuses to open without a valid link and leads back to sign-in', async ({ page }) => {
  await page.goto('/account/password');
  await expect(page.getByRole('heading', { name: 'Link unavailable' })).toBeVisible();
  await expect(page.getByLabel(/new password/i)).toHaveCount(0);
  await page.getByRole('button', { name: 'Return to sign in' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Sign in to AiTask' })).toBeVisible();
});
