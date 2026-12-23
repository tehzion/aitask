import { expect, type Page } from '@playwright/test';

/** The app's own confirmation dialog (src/components/ConfirmHost.tsx). */
export const appQuestion = (page: Page) => page.locator('[aria-labelledby="app-confirm-title"]');

/** Wait for the question, check its wording when given, then confirm or cancel it. */
export const answerAppQuestion = async (page: Page, confirm: boolean, title?: string) => {
  const question = appQuestion(page);
  await expect(question).toBeVisible();
  if (title) await expect(question.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await question.getByRole('button').nth(confirm ? 1 : 0).click();
  await expect(question).toHaveCount(0);
};

/** Confirm any question that gets in the way of a later step. */
export const confirmAppQuestions = (page: Page) =>
  page.addLocatorHandler(appQuestion(page), question => question.getByRole('button').nth(1).click());
