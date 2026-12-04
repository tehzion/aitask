import { expect, test } from '@playwright/test';

test.use({ timezoneId: 'Asia/Kuala_Lumpur' });

test('Manage work lists companies with no next month scheduled, and drops them once scheduled', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-04T04:00:00Z') });
  await page.goto('/login');
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  const draftId = await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const state = useStore.getState();
    const pm = state.users.find(user => user.role === 'Project Manager' && !user.isSuperAdmin)!;
    enablePasswordResetBypass(pm.id);
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${pm.id}`, 'acknowledged');
    useStore.setState({ currentUser: { ...pm, mustResetPassword: false }, clients: [], projects: [], clientPlans: [], serviceCycles: [], deliverables: [], servicePricingSnapshots: [],
      backend: { ...state.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 } });
    const make = (name: string, startDate: string, billingDay: number, contractEndDate?: string) => {
      const created = useStore.getState().createClientWithPlan({ clientName: name, planName: `${name} plan`, origin: 'custom',
        serviceItems: [{ id: name, name: 'Management', platforms: [], unit: 'month', quantity: 1, unitPriceMinor: 100000 }],
        startDate, billingDay, contractEndDate, discountType: 'none', discountValue: 0, taxRateBps: 0 });
      if (!created.ok) throw new Error(created.error);
      const activated = useStore.getState().activateClientPlan(created.planId!);
      if (!activated.ok) throw new Error(activated.error);
      return created.planId!;
    };
    make('Missed Co', '2026-11-02', 2);
    // A one-month contract end date is a reminder only: still listed.
    make('Soon Co', '2026-11-05', 5, '2026-12-04');
    const drafted = make('Drafted Co', '2026-11-09', 9);
    make('Later Co', '2026-11-28', 28);
    const revision = useStore.getState().createClientPlanRevision(drafted);
    if (!revision.ok) throw new Error(revision.error);
    return revision.planId!;
  });
  await page.goto('/manage');
  const panel = page.getByRole('region', { name: 'Next month’s plans needed' });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('1 company has not started its month.');
  await expect(panel.getByRole('listitem')).toHaveText([/Missed Co.*No plan written yet.*Month not started/s, /Soon Co.*No plan written yet.*Contract ended.*renew or stop\?.*1 day left/s, /Drafted Co.*Draft written, not scheduled.*5 days left/s]);
  await expect(panel).not.toContainText('Later Co');
  await expect(panel.getByRole('link', { name: 'Missed Co', exact: true })).toHaveAttribute('href', /\/clients\/.+\?tab=plan$/);

  await page.evaluate(async id => {
    const { useStore } = await import('/src/store/index.ts');
    const scheduled = useStore.getState().scheduleClientPlanRevision(id, '2026-12-09');
    if (!scheduled.ok) throw new Error(scheduled.error);
  }, draftId);
  await expect(panel.getByRole('listitem')).toHaveCount(2);
  await expect(panel).not.toContainText('Drafted Co');
});
