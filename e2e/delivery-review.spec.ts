import { answerAppQuestion } from './appQuestion';
import { expect, test } from '@playwright/test';
test.use({ timezoneId: 'Asia/Kuala_Lumpur' });
const seedReview = async (page: import('@playwright/test').Page, locale: string) => {
  await page.setViewportSize(locale === 'zh' ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
  await page.clock.install({ time: new Date('2026-10-12T04:00:00Z') });
  await page.goto('/login');
  await expect(page.getByLabel('Email or username')).toBeVisible();
  await page.evaluate(async locale => {
    localStorage.setItem('aitask:locale', locale);
    const { useStore, stopBackendAutoSync } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const state = useStore.getState();
    const boss = state.users.find(user => user.isSuperAdmin)!;
    enablePasswordResetBypass(boss.id);
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${boss.id}`, 'acknowledged');
    const client = { ...state.clients[0], id: 'review-client', clientName: 'Review Company', createdBy: boss.id };
    const plan = { ...state.clientPlans[0], id: 'review-plan', clientId: client.id, clientName: client.clientName, name: 'Review Plan', status: 'Active' as const, revision: 1 };
    const cycle = { ...state.serviceCycles[0], id: 'review-cycle', planId: plan.id, clientId: client.id, clientName: client.clientName, status: 'Draft' as const, periodStart: '2026-10-01', periodEnd: '2026-10-31', serviceItems: [] };
    const deliverable = { ...state.deliverables[0], id: 'review-deliverable', cycleId: cycle.id, planId: plan.id, clientId: client.id, clientName: client.clientName, title: 'Review output', status: 'Planned' as const, taskIds: [], attachments: [] };
    const task = { ...state.tasks[0], id: 'review-task', clientId: client.id, clientName: client.clientName, title: 'Completed review work', assignedTo: boss.id, createdBy: boss.id, status: 'Completed' as const, isCompleted: true, completedAt: '2026-10-12T04:00:00Z', deliverableId: undefined, serviceCycleId: undefined, projectId: undefined,
      generatedFromDeliverable: false, workflowStepId: undefined, workflowStepKind: undefined, workflowTemplateId: undefined, workflowTemplateRevision: undefined, predecessorTaskIds: [], internalReview: undefined };
    useStore.setState({ currentUser: { ...boss, mustResetPassword: false }, clients: [client], clientPlans: [plan], serviceCycles: [cycle], deliverables: [deliverable], tasks: [task, { ...task, id: 'review-task-second', title: 'Second review work' }], projects: [],
      backend: { ...state.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 } });
    stopBackendAutoSync();
  }, locale);
  await page.goto('/clients/review-client');
};
for (const locale of ['en', 'zh']) test(`delivery review preserves pending actions and empty progress (${locale})`, async ({ page }) => {
  await seedReview(page, locale);
  const panel = page.getByRole('region', { name: locale === 'en' ? 'Delivery records' : '交付记录' });
  await expect(panel).toBeVisible();
  // Linking is optional and folded away until asked for.
  await panel.getByRole('button', { name: locale === 'en' ? /^Link completed tasks to deliverables \(optional\)/ : /^将已完成任务关联到交付物（可选）/ }).click();
  await expect(page.getByText('0%', { exact: true })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: locale === 'en' ? 'Start month' : '开始本月', exact: true })).toBeVisible();
  await expect(panel.getByText(locale === 'en' ? 'Starting this month lets the team begin work and makes its deliverables visible to the client.' : '开始本月后，团队可以开始工作，客户也能看到本月的交付内容。', { exact: true })).toBeVisible();
  await expect(page.getByText(locale === 'en' ? 'Starting this month lets the team begin work and makes its deliverables visible to the client.' : '开始本月后，团队可以开始工作，客户也能看到本月的交付内容。', { exact: true })).toHaveCount(2);
  const selectors = panel.getByRole('combobox');
  await selectors.nth(0).selectOption('review-deliverable');
  await selectors.nth(1).selectOption('review-deliverable');
  await page.getByRole('tab', { name: locale === 'en' ? 'Activity / Files' : '动态 / 文件', exact: true }).click();
  await expect(panel).toBeHidden();
  await page.getByRole('tab', { name: locale === 'en' ? 'Plan & delivery' : '方案与交付', exact: true }).click();
  await expect(selectors.nth(0)).toHaveValue('review-deliverable');
  await expect(selectors.nth(1)).toHaveValue('review-deliverable');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({ commitPendingMutation: async () => ({ ok: false, error: 'The change is waiting to be saved.' }), retryPendingSave: async () => ({ ok: true }) });
  });
  await panel.getByRole('button', { name: locale === 'en' ? 'Link task' : '关联任务', exact: true }).nth(0).click();
  const retry = panel.getByRole('button', { name: locale === 'en' ? 'Retry pending save' : '重试待保存更改' });
  await expect(retry).toBeVisible();
  // Leaving the tab with a change still waiting asks first; staying keeps the retry.
  await page.getByRole('tab', { name: locale === 'en' ? 'Activity / Files' : '动态 / 文件', exact: true }).click();
  await answerAppQuestion(page, false);
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect(panel.getByRole('combobox')).toHaveValue('review-deliverable');
  await page.evaluate(async () => { const { useStore } = await import('/src/store/index.ts'); useStore.setState({ commitPendingMutation: async () => ({ ok: true }) }); });
  await panel.getByRole('button', { name: locale === 'en' ? 'Start month' : '开始本月', exact: true }).click();
  await expect(panel.getByRole('combobox')).toHaveValue('review-deliverable');
  const result = await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    return { cycle: useStore.getState().serviceCycles[0].status, deliverable: useStore.getState().deliverables[0].status, link: useStore.getState().tasks[0].deliverableId };
  });
  expect(result).toEqual({ cycle: 'Published', deliverable: 'Ready', link: 'review-deliverable' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: `/tmp/aitask-delivery-review-${locale}.png`, fullPage: true });
});

test('invalid links and expired drafts require explicit scoped review', async ({ page }) => {
  await seedReview(page, 'en');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    const foreign = { ...state.deliverables[0], id: 'foreign-output', clientId: 'foreign-company', title: 'Foreign secret output', taskIds: ['review-task'] };
    useStore.setState({ tasks: state.tasks.map(task => task.id === 'review-task' ? { ...task, deliverableId: foreign.id } : task),
      deliverables: [...state.deliverables, foreign], serviceCycles: [...state.serviceCycles, { ...state.serviceCycles[0], id: 'expired-review-cycle', periodStart: '2026-09-01', periodEnd: '2026-09-30' }] });
  });
  const panel = page.getByRole('region', { name: 'Delivery records' });
  await panel.getByRole('button', { name: /^Link completed tasks to deliverables \(optional\)/ }).click();
  await expect(panel.getByText('Invalid delivery link. Review before linking again.')).toBeVisible();
  await expect(panel.getByText('Foreign secret output')).toHaveCount(0);
  await expect(panel.getByRole('combobox')).toHaveCount(1);
  await panel.getByRole('button', { name: 'Older months not started (1)' }).click();
  await expect(panel.getByText(/Ended without starting/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Start month', exact: true })).toHaveCount(1);
  await panel.getByRole('button', { name: 'Remove invalid link' }).click();
  const confirm = page.getByRole('dialog', { name: 'Remove invalid delivery link' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(panel.getByRole('combobox')).toHaveCount(1);
  await panel.getByRole('button', { name: 'Remove invalid link' }).click();
  await expect(page.getByRole('dialog', { name: 'Remove invalid delivery link' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Remove invalid delivery link' }).getByRole('button', { name: 'Remove invalid link', exact: true }).click();
  await expect(panel.getByRole('combobox')).toHaveCount(2);
  const state = await page.evaluate(async () => {
    const store = (await import('/src/store/index.ts')).useStore.getState();
    return { taskExists: store.tasks.some(task => task.id === 'review-task'), taskLink: store.tasks.find(task => task.id === 'review-task')?.deliverableId,
      foreignLinks: store.deliverables.find(item => item.id === 'foreign-output')?.taskIds, oldCycle: store.serviceCycles.find(item => item.id === 'expired-review-cycle')?.status };
  });
  expect(state).toEqual({ taskExists: true, taskLink: undefined, foreignLinks: [], oldCycle: 'Draft' });
});

for (const action of ['link', 'publication']) test(`a restored-away delivery ${action} cannot report saved on retry`, async ({ page }) => {
  await seedReview(page, 'en');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({ commitPendingMutation: async () => ({ ok: false, error: 'Delivery confirmation timed out.' }), retryPendingSave: async () => ({ ok: true }) });
  });
  const panel = page.getByRole('region', { name: 'Delivery records' });
  await panel.getByRole('button', { name: /^Link completed tasks to deliverables \(optional\)/ }).click();
  if (action === 'link') {
    await panel.getByRole('combobox').first().selectOption('review-deliverable');
    await panel.getByRole('button', { name: 'Link task', exact: true }).first().click();
  } else await panel.getByRole('button', { name: 'Start month', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('Delivery confirmation timed out.');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState(state => ({ tasks: state.tasks.map(task => ({ ...task, serviceCycleId: undefined, deliverableId: undefined })),
      deliverables: state.deliverables.map(item => ({ ...item, taskIds: [], status: 'Planned' as const })),
      serviceCycles: state.serviceCycles.map(cycle => ({ ...cycle, status: 'Draft' as const })),
      backend: { ...state.backend, hasLocalChanges: false, pendingMutations: 0 } }));
  });
  await panel.getByRole('button', { name: 'Retry pending save', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('The pending delivery change is no longer available.');
  await expect(panel.getByText('Saved.', { exact: true })).toHaveCount(0);
  if (action === 'link') await expect(panel.getByRole('combobox').first()).toHaveValue('review-deliverable');
});
