import { expect, test } from '@playwright/test';

// The password page and the feedback results page had no browser tests.
// Without a valid link or reviewer sign-in they must fail safe.

test('the password page refuses to open without a valid link and leads back to sign-in', async ({ page }) => {
  await page.goto('/account/password');
  await expect(page.getByRole('heading', { name: 'Link unavailable' })).toBeVisible();
  await expect(page.getByLabel(/new password/i)).toHaveCount(0);
  await page.getByRole('button', { name: 'Return to sign in' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Sign in to AiTask' })).toBeVisible();
});

test('feedback results ask a reviewer to sign in and show no results without access', async ({ page }) => {
  await page.goto('/feedback/results');
  await expect(page.getByRole('heading', { name: 'Feedback reviewer login' })).toBeVisible();
  await expect(page.getByLabel('Reviewer email')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send secure sign-in link' })).toBeVisible();
  await expect(page.getByRole('button', { name: /export|download/i })).toHaveCount(0);
  await page.getByRole('link', { name: 'Return to feedback form' }).click();
  await expect(page).toHaveURL(/\/feedback$/);
});
