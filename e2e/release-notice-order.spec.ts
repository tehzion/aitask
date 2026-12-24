import { expect, test } from '@playwright/test';

test('the update notice stays usable when a task opens after it', async ({ page }) => {
  await page.goto('/login');
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  const taskId = await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    const task = state.tasks.find(item => state.users.some(user => user.id === item.assignedTo && user.role === 'Staff'))!;
    const staff = state.users.find(user => user.id === task.assignedTo)!;
    useStore.setState({ currentUser: { ...staff, mustResetPassword: false } });
    return task.id;
  });
  const notice = page.getByRole('button', { name: 'Happy working', exact: true });
  await expect(notice).toBeVisible();
  // The task finishes loading second.
  await page.evaluate(id => {
    window.history.pushState({}, '', `/tasks?taskId=${encodeURIComponent(id)}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, taskId);
  const dialogs = page.getByRole('dialog');
  await expect(dialogs).toHaveCount(2);
  // Escape and a click both reach the notice, never the task underneath.
  await expect(notice).toBeFocused();
  await notice.click({ timeout: 5_000 });
  await expect(notice).toHaveCount(0);
  await expect(dialogs).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialogs).toHaveCount(0);
});
