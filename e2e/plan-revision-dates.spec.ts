import { expect, test } from '@playwright/test';

for (const locale of ['en', 'zh']) test(`revision saves an inherited contract reminder before its effective date (${locale})`, async ({ page }) => {
  await page.addInitScript(value => localStorage.setItem('aitask:locale', value), locale);
  await page.clock.install({ time: new Date('2026-10-15T04:00:00Z') });
  await page.goto('/login');
  // Let the app finish its startup load so seeded state is not overwritten.
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  const seeded = await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const state = useStore.getState();
    const boss = state.users.find(user => user.isSuperAdmin)!;
    enablePasswordResetBypass(boss.id);
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${boss.id}`, 'acknowledged');
    useStore.setState({ currentUser: { ...boss, mustResetPassword: false }, clients: [], projects: [], tasks: [],
      clientPlans: [], serviceCycles: [], deliverables: [], servicePricingSnapshots: [],       backend: { ...state.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
    });
    const created = useStore.getState().createClientWithPlan({ clientName: 'Revision Feedback Co', planName: 'RM2250 PACKAGE', origin: 'custom',
      serviceItems: [{ id: 'fee', name: 'RM2250 PACKAGE', platforms: [], unit: 'month', quantity: 1, unitPriceMinor: 225000 }],
      startDate: '2026-09-30', billingDay: 30, discountType: 'none', discountValue: 0, taxRateBps: 800,
    });
    if (!created.ok) throw new Error(created.error);
    useStore.getState().updateDraftClientPlan(created.planId!, { contractEndDate: '2026-10-03' });
    useStore.getState().activateClientPlan(created.planId!);
    const revision = useStore.getState().createClientPlanRevision(created.planId!);
    if (!revision.ok) throw new Error(revision.error);
    return { clientId: created.clientId!, revisionId: revision.planId!, originalId: created.planId!, previousCycles: useStore.getState().serviceCycles };
  });
  await page.goto(`/clients/${seeded.clientId}`);
  await page.getByRole('tab', { name: locale === 'zh' ? '方案与交付' : 'Plan & delivery', exact: true }).click();
  const revision = page.getByRole('region', { name: locale === 'zh' ? '下月方案' : 'Next month’s plan', exact: true });
  await expect(revision).toContainText(locale === 'zh' ? '已保存为草稿，但尚未安排生效。' : 'Saved as a draft, but not scheduled.');
  const date = revision.getByLabel(locale === 'zh' ? '合同结束日期（仅提醒）' : 'Contract end date (reminder only)');
  await expect(date).toHaveValue('2026-10-03');
  await expect(date).toHaveAttribute('min', '2026-09-30');
  await expect(revision).toContainText(locale === 'zh' ? '2026年10月30日' : '30 Oct 2026');
  await revision.getByLabel(locale === 'zh' ? '方案名称' : 'Plan name', { exact: true }).fill('Revised RM2250 PACKAGE');
  await expect(revision).toContainText(locale === 'zh' ? '您有未保存的修改。' : 'You have unsaved edits.');
  await revision.getByRole('button', { name: locale === 'zh' ? '保存草稿' : 'Save draft', exact: true }).click();
  await expect(revision.getByText(locale === 'zh' ? '草稿已保存。安排前请检查更改。' : 'Draft saved. Review the changes before scheduling.', { exact: true })).toBeVisible();

  await page.reload();
  await page.getByRole('tab', { name: locale === 'zh' ? '方案与交付' : 'Plan & delivery', exact: true }).click();
  await expect(date).toHaveValue('2026-10-03');
  await expect(revision.getByLabel(locale === 'zh' ? '方案名称' : 'Plan name', { exact: true })).toHaveValue('Revised RM2250 PACKAGE');
  const saved = await page.evaluate(async ({ revisionId, originalId }) => {
    const state = (await import('/src/store/index.ts')).useStore.getState();
    return { revision: state.clientPlans.find(plan => plan.id === revisionId), original: state.clientPlans.find(plan => plan.id === originalId), cycles: state.serviceCycles };
  }, seeded);
  expect(saved.revision).toMatchObject({ startDate: '2026-10-30', contractEndDate: '2026-10-03', name: 'Revised RM2250 PACKAGE' });
  expect(saved.original).toMatchObject({ startDate: '2026-09-30', contractEndDate: '2026-10-03', name: 'RM2250 PACKAGE' });
  expect(saved.cycles).toEqual(seeded.previousCycles);

  await page.evaluate(async id => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState(state => ({ clientPlans: state.clientPlans.map(plan => plan.id === id ? { ...plan, status: 'Ended' as const } : plan) }));
  }, seeded.originalId);
  await revision.getByRole('button', { name: locale === 'zh' ? '查看更改' : 'Review changes', exact: true }).click();
  await expect(revision.getByRole('button', { name: locale === 'zh' ? /开始下个月/ : /Start next month/ })).toBeVisible();
  await revision.getByRole('button', { name: locale === 'zh' ? '返回草稿' : 'Back to draft', exact: true }).click();
  await page.evaluate(async id => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState(state => ({ clientPlans: state.clientPlans.map(plan => plan.id === id ? { ...plan, status: 'Active' as const } : plan) }));
  }, seeded.originalId);

  await date.fill('2026-09-29');
  await revision.getByRole('button', { name: locale === 'zh' ? '保存草稿' : 'Save draft', exact: true }).click();
  expect(await date.evaluate(input => (input as HTMLInputElement).validity.rangeUnderflow)).toBe(true);
  expect(await page.evaluate(async id => (await import('/src/store/index.ts')).useStore.getState().clientPlans.find(plan => plan.id === id)?.contractEndDate, seeded.revisionId)).toBe('2026-10-03');
});

test('a revision can start early in the running month, or on any later date', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-15T04:00:00Z') });
  await page.goto('/login');
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  const seeded = await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const state = useStore.getState();
    const boss = state.users.find(user => user.isSuperAdmin)!;
    enablePasswordResetBypass(boss.id);
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${boss.id}`, 'acknowledged');
    useStore.setState({ currentUser: { ...boss, mustResetPassword: false }, clients: [], projects: [], tasks: [],
      clientPlans: [], serviceCycles: [], deliverables: [], servicePricingSnapshots: [], addons: [],
      backend: { ...state.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
    });
    const created = useStore.getState().createClientWithPlan({ clientName: 'Later Start Co', planName: 'META ADS X GRAPHIC DESIGN', origin: 'custom',
      serviceItems: [{ id: 'ads', name: 'META ADS X GRAPHIC DESIGN', platforms: ['FB&IG'], unit: 'month', quantity: 1, unitPriceMinor: 100000 }],
      startDate: '2026-10-09', billingDay: 9, discountType: 'none', discountValue: 0, taxRateBps: 0,
    });
    if (!created.ok) throw new Error(created.error);
    useStore.getState().activateClientPlan(created.planId!);
    const revision = useStore.getState().createClientPlanRevision(created.planId!);
    if (!revision.ok) throw new Error(revision.error);
    return { clientId: created.clientId!, revisionId: revision.planId! };
  });
  const stored = () => page.evaluate(async id => {
    const plan = (await import('/src/store/index.ts')).useStore.getState().clientPlans.find(item => item.id === id)!;
    return { startDate: plan.startDate, effectiveFromCycleStart: plan.effectiveFromCycleStart, status: plan.revisionScheduleStatus };
  }, seeded.revisionId);

  await page.goto(`/clients/${seeded.clientId}`);
  await page.getByRole('tab', { name: 'Plan & delivery', exact: true }).click();
  const editor = page.getByRole('region', { name: 'Next month’s plan', exact: true });
  const start = editor.getByLabel('Start date');
  await expect(start).toBeEnabled();
  await expect(start).toHaveValue('2026-11-09');
  // Any day after the running month began is allowed too; that month then ends early.
  await expect(start).toHaveAttribute('min', '2026-10-10');
  await expect(editor).toContainText('Pick any date from 10 Oct 2026.');
  await start.fill('2026-10-20');
  await expect(editor).toContainText('The running month will end on 19 Oct 2026.');
  await editor.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(editor.getByText('Draft saved. Review the changes before scheduling.', { exact: true })).toBeVisible();
  expect((await stored()).startDate).toBe('2026-10-20');

  // A day between billing dates, far ahead, is allowed; the first month is then short.
  await start.fill('2028-02-15');
  await expect(editor).toContainText('The first month runs to 8 Mar 2028, then monthly from the billing day.');
  await editor.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(editor.getByText('Draft saved. Review the changes before scheduling.', { exact: true })).toBeVisible();
  expect((await stored()).startDate).toBe('2028-02-15');

  // A later billing date is saved, shown as the proposed start, and survives a reload.
  await start.fill('2026-12-09');
  await editor.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(editor.getByText('Draft saved. Review the changes before scheduling.', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('tab', { name: 'Plan & delivery', exact: true }).click();
  await expect(start).toHaveValue('2026-12-09');
  await expect(editor).toContainText('Proposed start: 9 Dec 2026');

  // Scheduling uses that date, not the first boundary.
  await editor.getByRole('button', { name: 'Review changes', exact: true }).click();
  await editor.getByRole('button', { name: 'Schedule for 9 Dec 2026' }).click();
  await expect(editor.getByText('Next month’s plan is scheduled.', { exact: true })).toBeVisible();
  expect(await stored()).toEqual({ startDate: '2026-12-09', effectiveFromCycleStart: '2026-12-09', status: 'scheduled' });
});
