import { expect, test, type Page } from '@playwright/test';

const signInAs = async (page: Page, change: { canSeePrices: boolean }) => {
  await page.goto('/login');
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  await page.evaluate(async ({ canSeePrices }) => {
    const { useStore } = await import('/src/store/index.ts');
    const { defaultRolePermissions } = await import('/src/lib/access.ts');
    const state = useStore.getState();
    const {cyclePaymentSummary}=await import('/src/lib/cyclePayments.ts');
    const reviews = state.serviceCycles.map(c=>{
      const summary = cyclePaymentSummary(c,state.servicePricingSnapshots,state.serviceCyclePayments);
      return {cycle_id:c.id,client_id:c.clientId,gross_minor:summary.total,credit_minor:0,decision:'verified',
        issued_on:c.periodStart,due_on:c.periodEnd,receipts:Object.fromEntries(summary.receipts.map(r=>[r.id,!!r.voidedAt]))};
    });
    localStorage.setItem(JSON.stringify(['aitask_invoice_reviews',false,'u-boss']),JSON.stringify(reviews));
    const boss = state.users.find(user => user.id === 'u-boss')!;
    const pm = state.users.find(user => user.role === 'Project Manager')!;
    const user = canSeePrices ? boss : { ...pm, isSuperAdmin: false, permissions: { ...defaultRolePermissions['Project Manager'], viewServicePrices: false } };
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${user.id}`, 'acknowledged');
    const late = { ...state.tasks[0], id: 'health-late', title: 'Late poster', clientName: 'UrbanEats', status: 'In Progress' as const, isCompleted: false, dueDate: '2020-01-01', workState: undefined };
    // Sample due dates pass as the calendar moves on; only the task added here may be late.
    const current = state.tasks.map(task => (task.clientName === 'UrbanEats' ? { ...task, dueDate: '2099-12-31' } : task));
    useStore.setState({ currentUser: { ...user, mustResetPassword: false }, tasks: [...current, late], projects: canSeePrices ? state.projects : [],
      clients: state.clients.map(client => (client.clientName === 'UrbanEats' ? { ...client, createdBy: user.id } : client)) });
  }, change);
  // Signing in opens the person's own home page; leaving before that finishes would be undone.
  await expect(page).toHaveURL(change.canSeePrices ? /:\d+\/$/ : /\/manage$/);
  await expect(page.locator('main h1')).toBeVisible();
  // Click, do not reload: a reload would restore the demo person's own access.
  await page.getByRole('link', { name: 'Companies', exact: true }).click();
};

test('Companies shows how each company is doing, with contacts and staff in Details', async ({ page }) => {
  await signInAs(page, { canSeePrices: true });
  const card = page.getByTestId('company-card').filter({ hasText: 'UrbanEats' });
  await expect(card).toContainText('3 of 7 done');
  await expect(card).toContainText('1 late');
  await expect(card).toContainText('2 months unpaid');
  for (const moved of ['Aisha Rahman', 'aisha@urbaneats.example', 'Owner:', 'Assigned staff']) await expect(card).not.toContainText(moved);
  await card.getByRole('button', { name: 'Details', exact: true }).click();
  const details = page.getByRole('dialog');
  await expect(details).toContainText('Aisha Rahman');
  await expect(details.getByRole('link', { name: 'Website' })).toHaveAttribute('href', 'https://urbaneats.example/');
});

test('someone without price access never learns that a company has not paid', async ({ page }) => {
  await signInAs(page, { canSeePrices: false });
  const card = page.getByTestId('company-card').filter({ hasText: 'UrbanEats' });
  await expect(card).toContainText('3 of 7 done');
  expect(await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    return useStore.getState().currentUser?.permissions?.viewServicePrices;
  })).toBe(false);
  await expect(card).not.toContainText('unpaid');
  await card.getByRole('link', { name: 'Workspace' }).click();
  await expect(page.getByText('Plan History', { exact: true })).toBeVisible();
  await expect(page.getByText(/months? unpaid/)).toHaveCount(0);
});

test('a payment link opens the folded payments and shows that month', async ({ page }) => {
  await signInAs(page, { canSeePrices: true });
  await page.getByText('Unpaid months', { exact: true }).click();
  await page.locator('a[href*="#payment-"]').first().click();
  const row = page.locator('tr[id^="payment-"]').first();
  await expect(row).toBeVisible();
  await expect(row).toBeInViewport();
});
