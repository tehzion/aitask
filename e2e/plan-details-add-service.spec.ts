import { expect, test } from '@playwright/test';

test('PM corrects a historical plan and sees the date changes in Activity', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-15T04:00:00Z') });
  await page.goto('/login');
  const seeded = await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const state = useStore.getState();
    const pm = state.users.find(user => user.role === 'Project Manager' && !user.isSuperAdmin)!;
    enablePasswordResetBypass(pm.id);
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${pm.id}`, 'acknowledged');
    useStore.setState({
      currentUser: { ...pm, mustResetPassword: false },
      clients: [], clientPlans: [], tasks: [], projects: [], serviceCycles: [],
      servicePricingSnapshots: [], deliverables: [], cycleComments: [],
      backend: { ...state.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
    });
    const created = useStore.getState().createClientWithPlan({
      clientName: 'Plan dates company', planName: 'Old plan', origin: 'custom',
      serviceItems: [{ id: 'service', name: 'Design', platforms: [], unit: 'post', quantity: 1, unitPriceMinor: 10000 }],
      startDate: '2026-08-01', contractEndDate: '2026-09-01',
      billingDay: 1, discountType: 'none', discountValue: 0, taxRateBps: 0,
    });
    if (!created.ok) throw new Error(created.error);
    const activation = useStore.getState().activateClientPlan(created.planId!);
    if (!activation.ok) throw new Error(activation.error);
    const published = useStore.getState().setServiceCycleStatus(activation.cycleId!, 'Published');
    if (!published.ok) throw new Error(published.error);
    const saved = useStore.getState();
    const plan = saved.clientPlans[0];
    useStore.setState({ clientPlans: [
      { ...plan, status: 'Ended', nextCycleStart: undefined },
      { ...plan, id: 'current-plan', name: 'Current plan', revision: 2, startDate: '2026-10-01', contractEndDate: '2027-10-01', nextCycleStart: '2026-11-01' },
    ] });
    return { clientId: created.clientId!, planId: plan.id, cycleId: activation.cycleId!, actor: pm.name };
  });

  await page.goto(`/clients/${seeded.clientId}?cycleId=${seeded.cycleId}`);
  await page.getByRole('button', { name: 'Edit plan dates', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit plan dates', exact: true });
  await expect(dialog.getByText('Old plan', { exact: true })).toBeVisible();
  await dialog.getByLabel('Start date', { exact: true }).fill('2026-08-03');
  await dialog.getByLabel('Monthly billing day').fill('3');
  await dialog.getByLabel('Contract end date (reminder only)').fill('2026-09-03');
  await dialog.getByRole('button', { name: 'Save dates', exact: true }).click();
  await expect(dialog).toBeHidden();

  const saved = await page.evaluate(async ({ planId, cycleId }) => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    return {
      historical: state.clientPlans.find(plan => plan.id === planId),
      current: state.clientPlans.find(plan => plan.id === 'current-plan'),
      cycle: state.serviceCycles.find(cycle => cycle.id === cycleId),
    };
  }, seeded);
  expect(saved.historical).toMatchObject({ status: 'Ended', startDate: '2026-08-03', billingDay: 3, contractEndDate: '2026-09-03' });
  expect(saved.current).toMatchObject({ startDate: '2026-10-01', billingDay: 1, contractEndDate: '2027-10-01' });
  expect(saved.cycle).toMatchObject({ periodStart: '2026-08-01', periodEnd: '2026-08-31', status: 'Published' });

  await page.getByRole('tab', { name: 'Activity / Files', exact: true }).click();
  await page.reload();
  const log = page.getByRole('region', { name: 'Plan date changes', exact: true });
  await expect(log.getByText(seeded.actor, { exact: true })).toBeVisible();
  await expect(log).toContainText('1 Aug 2026 → 3 Aug 2026');
  await expect(log).toContainText('1 → 3');
  await expect(log).toContainText('1 Sep 2026 → 3 Sep 2026');
});

for (const locale of ['en', 'zh'] as const) test(`plan details adds a service through one revision editor (${locale})`, async ({ page }) => {
  const zh = locale === 'zh';
  await page.addInitScript(value => localStorage.setItem('aitask:locale', value), locale);
  await page.clock.install({ time: new Date('2026-10-15T04:00:00Z') });
  await page.goto('/login');
  const seeded = await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const state = useStore.getState();
    const boss = state.users.find(user => user.isSuperAdmin)!;
    enablePasswordResetBypass(boss.id);
    localStorage.setItem(`aitask:release-notice:2026-10-project-workflows:${boss.id}`, 'acknowledged');
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${boss.id}`, 'acknowledged');
    useStore.setState({
      currentUser: { ...boss, mustResetPassword: false },
      clients: [], clientPlans: [], tasks: [], projects: [], serviceCycles: [], serviceCyclePayments: [],
      servicePricingSnapshots: [], deliverables: [], addons: [],
      backend: { ...state.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
    });
    const created = useStore.getState().createClientWithPlan({
      clientName: 'Plan details company', planName: 'Original scope', origin: 'custom',
      serviceItems: [{ id: 'original-service', name: 'Design', platforms: ['Instagram'], unit: 'post', quantity: 1, unitPriceMinor: 10000 }],
      startDate: '2026-10-01', billingDay: 1, discountType: 'none', discountValue: 0, taxRateBps: 0,
    });
    if (!created.ok) throw new Error(created.error);
    const activated = useStore.getState().activateClientPlan(created.planId!);
    if (!activated.ok) throw new Error(activated.error);
    const original = useStore.getState().clientPlans.find(plan => plan.id === created.planId)!;
    return {
      clientId: created.clientId!,
      planId: created.planId!,
      originalName: original.name,
      originalItems: original.serviceItems.map(item => item.name),
      cycles: structuredClone(useStore.getState().serviceCycles.filter(cycle => cycle.clientId === created.clientId)),
    };
  });

  await page.goto(`/clients/${seeded.clientId}`);
  await page.getByRole('tab', { name: zh ? '方案与交付' : 'Plan & delivery', exact: true }).click();
  await page.getByRole('button', { name: zh ? '编辑详情' : 'Edit details', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: zh ? '编辑详情' : 'Edit details' });
  await expect(dialog).toBeVisible();
  await expect(page.locator('#next-month-plan')).toHaveCount(1);

  await dialog.getByRole('button', { name: zh ? '添加服务' : 'Add service', exact: true }).click();
  await dialog.getByLabel(zh ? '服务名称' : 'Service name', { exact: true }).last().fill('Paid social');
  await dialog.getByLabel(zh ? '单价（马币）' : 'Unit price (MYR)', { exact: true }).last().fill('150');
  await dialog.getByRole('button', { name: zh ? '保存草稿' : 'Save draft', exact: true }).click();
  await expect(dialog.getByText(zh ? '草稿已保存。安排前请检查更改。' : 'Draft saved. Review the changes before scheduling.', { exact: true })).toBeVisible();

  const saved = await page.evaluate(async ({ planId, clientId }) => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    const original = state.clientPlans.find(plan => plan.id === planId);
    const revision = state.clientPlans.find(plan => plan.supersedesPlanId === planId && plan.status === 'Draft');
    return {
      originalItems: original?.serviceItems.map(item => item.name) || [],
      revisionItems: revision?.serviceItems.map(item => item.name) || [],
      revisionItem: revision?.serviceItems.find(item => item.name === 'Paid social'),
      cycles: state.serviceCycles.filter(cycle => cycle.clientId === clientId),
    };
  }, seeded);
  expect(saved.originalItems).toEqual(['Design']);
  expect(saved.revisionItems).toEqual(['Design', 'Paid social']);
  expect(saved.revisionItem).toMatchObject({ quantity: 1, unitPriceMinor: 15000 });
  expect(saved.cycles).toEqual(seeded.cycles);

  await dialog.getByRole('button', { name: zh ? '查看更改' : 'Review changes', exact: true }).click();
  await dialog.getByRole('button', { name: new RegExp(`^${zh ? '安排于' : 'Schedule for'}`) }).click();
  await expect(dialog.getByText(zh ? '下月方案已排定。' : 'Next month’s plan is scheduled.', { exact: true })).toBeVisible();
  await expect(page.locator('#next-month-plan')).toHaveCount(1);
  await dialog.getByRole('button', { name: zh ? '关闭' : 'Close', exact: true }).click();

  const scheduled = await page.evaluate(async ({ planId, clientId }) => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    return {
      original: state.clientPlans.find(plan => plan.id === planId),
      revision: state.clientPlans.find(plan => plan.supersedesPlanId === planId),
      cycles: state.serviceCycles.filter(cycle => cycle.clientId === clientId),
    };
  }, seeded);
  expect(scheduled.original).toMatchObject({ name: seeded.originalName, status: 'Active' });
  expect(scheduled.original?.serviceItems.map(item => item.name)).toEqual(['Design']);
  expect(scheduled.revision).toMatchObject({ revisionScheduleStatus: 'scheduled' });
  expect(scheduled.revision?.serviceItems.map(item => item.name)).toEqual(['Design', 'Paid social']);
  expect(scheduled.cycles).toEqual(seeded.cycles);
});
