import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

type Who = 'pm' | 'hod' | 'staff' | 'boss';

/**
 * One PM's portfolio: a project with every task finished, one already closed,
 * one marked completed with an unfinished milestone, one with open work (not
 * past), and one finished long ago.
 */
const seed = async (page: Page, who: Who, locale: 'en' | 'zh' = 'en') => {
  await page.goto('/login');
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  await page.evaluate(async ({ role, lang }) => {
    localStorage.setItem('aitask:locale', lang);
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const state = useStore.getState();
    const pm = state.users.find(user => user.role === 'Project Manager' && !user.isSuperAdmin)!;
    const boss = state.users.find(user => user.isSuperAdmin)!;
    const hod = state.users.find(user => user.role === 'HOD')!;
    const staff = state.users.find(user => user.role === 'Staff' && (user.departments || []).includes('Designer'))!;
    for (const user of [pm, boss, hod, staff]) {
      enablePasswordResetBypass(user.id);
      localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${user.id}`, 'acknowledged');
    }
    const actor = role === 'pm' ? pm : role === 'boss' ? boss : role === 'hod' ? hod : staff;
    const iso = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();
    const ymd = (offset: number) => iso(offset).slice(0, 10);
    const base = { ...state.tasks[0], clientId: 'past-co', clientName: 'Past Co', department: 'Designer', createdBy: pm.id, assignedBy: pm.id,
      assignedTo: staff.id, responsibleHodId: hod.id, serviceType: 'Design', priority: 'Medium', startDate: ymd(-40), comments: [], approvalHistory: [],
      workHistory: [], workState: {}, revisionCount: 0, visibility: 'internal', clientApprovalStatus: 'Approved', approvalMode: 'pm',
      status: 'Completed', isCompleted: true, deliverableId: undefined, serviceCycleId: undefined, generatedFromDeliverable: undefined,
      workflowStepId: undefined, workflowStepKind: undefined, predecessorTaskIds: [] };
    const project = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, clientId: 'past-co', clientName: 'Past Co', projectName: name,
      createdBy: pm.id, projectManagerIds: [pm.id], hodMemberIds: [hod.id], staffMemberIds: [staff.id], includedRevisions: 2, services: ['Design'],
      startDate: ymd(-60), deadline: ymd(-5), status: 'Active', milestones: [], ...extra });
    useStore.setState({
      currentUser: { ...actor, mustResetPassword: false },
      clients: [{ id: 'past-co', clientName: 'Past Co', createdBy: pm.id, createdAt: '', updatedAt: '' }] as never,
      projects: [
        project('p-finished', 'Spring campaign'),
        project('p-closed', 'Winter launch', { status: 'Closed', closedAt: iso(-20), closedBy: pm.id }),
        project('p-completed', 'Autumn refresh', { status: 'Completed', milestones: [{ id: 'm1', name: 'Final report', targetDate: ymd(-3), status: 'In Progress' }] }),
        project('p-live', 'Live retainer'),
        project('p-old', 'Old rebrand'),
      ] as never,
      tasks: [
        { ...base, id: 'f-1', title: 'Spring poster', projectId: 'p-finished', projectName: 'Spring campaign', dueDate: ymd(-10), completedAt: iso(-6), workState: { handedInAt: iso(-11) }, clientRating: { stars: 4, ratedBy: pm.id, ratedAt: iso(-5) } },
        { ...base, id: 'f-2', title: 'Spring reel', projectId: 'p-finished', projectName: 'Spring campaign', dueDate: ymd(-10), completedAt: iso(-4), workState: { handedInAt: iso(-8) } },
        { ...base, id: 'f-3', title: 'Spring banner', projectId: 'p-finished', projectName: 'Spring campaign', status: 'Cancelled', isCompleted: false, dueDate: ymd(-9) },
        { ...base, id: 'c-1', title: 'Winter teaser', projectId: 'p-closed', projectName: 'Winter launch', dueDate: ymd(-25), completedAt: iso(-22) },
        { ...base, id: 'a-1', title: 'Autumn deck', projectId: 'p-completed', projectName: 'Autumn refresh', dueDate: ymd(-12), completedAt: iso(-12) },
        { ...base, id: 'l-1', title: 'Live open post', projectId: 'p-live', projectName: 'Live retainer', status: 'In Progress', isCompleted: false, completedAt: undefined, dueDate: ymd(4) },
        { ...base, id: 'l-2', title: 'Live done post', projectId: 'p-live', projectName: 'Live retainer', dueDate: ymd(-2), completedAt: iso(-2) },
        { ...base, id: 'o-1', title: 'Old logo', projectId: 'p-old', projectName: 'Old rebrand', dueDate: ymd(-400), completedAt: iso(-398) },
      ],
      notifications: [],
      backend: { ...state.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
    });
  }, { role: who, lang: locale });
};

const tabs = (page: Page) => page.getByRole('tablist', { name: 'Work by stage' });
const rows = (page: Page) => page.getByTestId('past-project');
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });
const projectStatus = (page: Page, id: string) => page.evaluate(async projectId => (await import('/src/store/index.ts')).useStore.getState().projects.find(item => item.id === projectId)?.status, id);

test('a PM finds finished projects in Past work, newest first, without projects that still have open work', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage');
  await expect(tabs(page).getByRole('tab', { name: /^Past work/ })).toContainText('4');
  await tabs(page).getByRole('tab', { name: /^Past work/ }).click();
  await expect(page).toHaveURL(/tab=past/);
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page).nth(0)).toContainText('Spring campaign');
  await expect(rows(page).nth(1)).toContainText('Autumn refresh');
  await expect(rows(page).nth(2)).toContainText('Winter launch');
  await expect(rows(page).nth(3)).toContainText('Old rebrand');
  await expect(page.getByRole('tabpanel')).not.toContainText('Live retainer');

  const spring = row(page, 'Spring campaign');
  await expect(spring).toContainText('All work finished');
  await expect(spring).toContainText('2 finished');
  await expect(spring).toContainText('1 cancelled');
  // Judged by the hand-in: one handed in a day early, one two days late.
  await expect(spring).toContainText('1 of 2 finished on time');
  await expect(spring).toContainText('★ 4.0');
  await expect(row(page, 'Winter launch')).toContainText('Closed');
  await expect(row(page, 'Autumn refresh')).toContainText('Completed');

  // Stage-only tools stay away from Past work.
  await expect(page.getByRole('button', { name: 'Select tasks' })).toHaveCount(0);
});

test('expanding a project lists its tasks and opens one in place, then returns to Past work', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage?tab=past');
  const spring = row(page, 'Spring campaign');
  await spring.locator('summary').click();
  const list = spring.getByRole('list', { name: 'Tasks in this project' });
  await expect(list.getByRole('button')).toHaveCount(3);
  await expect(list.getByRole('button', { name: /Spring poster/ })).toContainText('On time');
  await expect(list.getByRole('button', { name: /Spring reel/ })).toContainText('Late');
  await expect(list.getByRole('button', { name: /Spring banner/ })).toContainText('Cancelled');
  await list.getByRole('button', { name: /Spring poster/ }).click();
  await expect(page).toHaveURL(/taskId=f-1/);
  await expect(page).toHaveURL(/tab=past/);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page).toHaveURL(/tab=past/);
  await expect(tabs(page).getByRole('tab', { selected: true })).toContainText('Past work');
});

test('a PM completes, closes and reopens a project from Past work', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage?tab=past');
  const spring = row(page, 'Spring campaign');
  await spring.locator('summary').click();
  await spring.getByRole('button', { name: 'Mark project completed' }).click();
  await expect.poll(() => projectStatus(page, 'p-finished')).toBe('Completed');
  await expect(spring.locator('summary')).toContainText('Completed');
  await spring.getByRole('button', { name: 'Close project' }).click();
  await expect.poll(() => projectStatus(page, 'p-finished')).toBe('Closed');
  await expect(spring.locator('summary')).toContainText('Closed');
  await spring.getByRole('button', { name: 'Reopen project' }).click();
  await expect.poll(() => projectStatus(page, 'p-finished')).toBe('Active');
  // Reopened with every task finished, it is still past work.
  await expect(spring.locator('summary')).toContainText('All work finished');
});

test('a PM marks every finished project completed at once, after confirming', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage?tab=past');
  const bulk = page.getByTestId('past-bulk-complete');
  await expect(bulk).toContainText('2 projects have all their work finished but are still open.');
  await bulk.getByRole('button', { name: 'Mark all completed' }).click();
  await expect(bulk).toContainText('Mark these 2 projects completed?');
  await bulk.getByRole('button', { name: 'Cancel' }).click();
  expect(await projectStatus(page, 'p-finished')).toBe('Active');
  expect(await projectStatus(page, 'p-old')).toBe('Active');

  await bulk.getByRole('button', { name: 'Mark all completed' }).click();
  await bulk.getByRole('button', { name: 'Yes, mark completed' }).click();
  await expect(bulk.getByRole('status')).toHaveText('2 projects marked completed.');
  expect(await projectStatus(page, 'p-finished')).toBe('Completed');
  expect(await projectStatus(page, 'p-old')).toBe('Completed');
  // Projects already completed or closed, and projects with open work, are left alone.
  expect(await projectStatus(page, 'p-completed')).toBe('Completed');
  expect(await projectStatus(page, 'p-closed')).toBe('Closed');
  expect(await projectStatus(page, 'p-live')).toBe('Active');
  await expect(bulk.getByRole('button', { name: 'Mark all completed' })).toHaveCount(0);
  await expect(row(page, 'Spring campaign').locator('summary')).toContainText('Completed');
  // Tasks are untouched.
  const taskStatuses = await page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().tasks.map(task => `${task.id}:${task.status}`).join(','));
  expect(taskStatuses).toBe('f-1:Completed,f-2:Completed,f-3:Cancelled,c-1:Completed,a-1:Completed,l-1:In Progress,l-2:Completed,o-1:Completed');
});

test('bulk completion follows the period filter and search, and reports a failed save', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage?tab=past');
  await page.getByRole('group', { name: 'Finished in' }).getByRole('button', { name: 'Last 3 months' }).click();
  const bulk = page.getByTestId('past-bulk-complete');
  await expect(bulk).toContainText('1 project has all its work finished but is still open.');
  await page.getByRole('searchbox', { name: 'Search task, company or person' }).fill('winter');
  await expect(bulk).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search task, company or person' }).fill('');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({ commitPendingMutation: async () => ({ ok: false, error: 'The change could not be saved.' }) });
  });
  await bulk.getByRole('button', { name: 'Mark all completed' }).click();
  await expect(bulk).toContainText('Mark this project completed?');
  await bulk.getByRole('button', { name: 'Yes, mark completed' }).click();
  await expect(bulk.getByRole('alert')).toBeVisible();
});

test('closing a project with an unfinished milestone asks first', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage?tab=past');
  const autumn = row(page, 'Autumn refresh');
  await autumn.locator('summary').click();
  await autumn.getByRole('button', { name: 'Close project' }).click();
  await expect(autumn).toContainText('Close it anyway?');
  await autumn.getByRole('button', { name: 'Cancel' }).click();
  expect(await projectStatus(page, 'p-completed')).toBe('Completed');
  await autumn.getByRole('button', { name: 'Close project' }).click();
  await autumn.getByRole('button', { name: 'Confirm closure' }).click();
  await expect.poll(() => projectStatus(page, 'p-completed')).toBe('Closed');
});

test('a save failure is reported and the project keeps its status on screen', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage?tab=past');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({ commitPendingMutation: async () => ({ ok: false, error: 'The change could not be saved.' }) });
  });
  const spring = row(page, 'Spring campaign');
  await spring.locator('summary').click();
  await spring.getByRole('button', { name: 'Mark project completed' }).click();
  await expect(spring.getByRole('alert')).toBeVisible();
});

test('period filter and search narrow Past work', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage?tab=past');
  const periods = page.getByRole('group', { name: 'Finished in' });
  await periods.getByRole('button', { name: 'Last 3 months' }).click();
  await expect(periods.getByRole('button', { name: 'Last 3 months' })).toHaveAttribute('aria-pressed', 'true');
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByRole('tabpanel')).not.toContainText('Old rebrand');
  await periods.getByRole('button', { name: 'All time' }).click();
  await expect(rows(page)).toHaveCount(4);
  const search = page.getByRole('searchbox', { name: 'Search task, company or person' });
  await search.fill('teaser');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Winter launch');
  await search.fill('nothing like this');
  await expect(page.getByRole('tabpanel')).toContainText('No work matches your search.');
});

test('the other tabs keep their counts and lists with Past work added', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage');
  await expect(tabs(page).getByRole('tab', { name: /^Active/ })).toContainText('1');
  await expect(tabs(page).getByRole('tab', { name: /^Completed/ })).toContainText('6');
  await expect(tabs(page).getByRole('tab', { name: /^Cancelled/ })).toContainText('1');
  await tabs(page).getByRole('tab', { name: /^Completed/ }).click();
  await expect(page.getByRole('tabpanel')).toContainText('Live done post');
  await expect(page.getByRole('button', { name: 'Select tasks' })).toHaveCount(0);
  await tabs(page).getByRole('tab', { name: /^Active/ }).click();
  await expect(page.getByRole('tabpanel')).toContainText('Live open post');
  await expect(page.getByRole('button', { name: 'Select tasks' })).toBeVisible();
});

test('Boss Koo also sees Past work and can act on any project', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'boss');
  await page.goto('/manage?tab=past');
  await expect(rows(page)).toHaveCount(4);
  const spring = row(page, 'Spring campaign');
  await spring.locator('summary').click();
  await expect(spring.getByRole('button', { name: 'Mark project completed' })).toBeVisible();
});

test('HODs keep the stage tabs only; Staff never reach the hub', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'hod');
  await page.goto('/manage?tab=past');
  await expect(tabs(page)).toBeVisible();
  await expect(tabs(page).getByRole('tab', { name: /^Past work/ })).toHaveCount(0);
  await expect(rows(page)).toHaveCount(0);
  await expect(tabs(page).getByRole('tab', { selected: true })).not.toContainText('Past work');

  await seed(page, 'staff');
  await page.goto('/manage?tab=past');
  await expect(page.getByRole('tablist', { name: 'Work by stage' })).toHaveCount(0);
  await expect(rows(page)).toHaveCount(0);
});

for (const [theme, viewport] of [['light', { width: 1280, height: 900 }], ['dark', { width: 390, height: 844 }]] as const) {
  test(`Past work is accessible and does not overflow: ${theme}, ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: theme });
    await seed(page, 'pm');
    await page.evaluate(value => localStorage.setItem('aitask-color-theme', value), theme);
    await page.goto('/manage?tab=past');
    const spring = row(page, 'Spring campaign');
    await spring.locator('summary').click();
    await expect(spring.getByRole('button', { name: 'Mark project completed' })).toBeVisible();
    const results = await new AxeBuilder({ page }).include('#main-content').analyze();
    expect(results.violations, results.violations.map(item => `${item.id} (${item.nodes.map(node => node.target.join(' ')).join(' | ')})`).join(', ')).toEqual([]);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    // Keyboard: the project row opens with Enter.
    const winter = row(page, 'Winter launch').locator('summary');
    await winter.focus();
    await page.keyboard.press('Enter');
    await expect(row(page, 'Winter launch').getByRole('list', { name: 'Tasks in this project' })).toBeVisible();
  });
}

test('Past work is fully translated in Chinese', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seed(page, 'pm', 'zh');
  await page.goto('/manage?tab=past');
  await expect(page.getByRole('tab', { name: /^过往工作/ })).toHaveAttribute('aria-selected', 'true');
  const spring = row(page, 'Spring campaign');
  await spring.locator('summary').click();
  const main = page.locator('#main-content');
  await expect(main).toContainText('全部时间');
  await expect(main).toContainText('工作已全部完成');
  await expect(spring).toContainText('已完成 2 项');
  await expect(spring).toContainText('2 项中 1 项准时');
  await expect(spring.getByRole('button', { name: '将项目标记为已完成' })).toBeVisible();
  await expect(page.getByTestId('past-bulk-complete')).toContainText('有 2 个项目的工作已全部完成，但仍处于进行中。');
  await expect(page.getByTestId('past-bulk-complete').getByRole('button', { name: '全部标记为已完成' })).toBeVisible();
  await expect(main).not.toContainText(/\{[a-z]+\}|Past work|All time|All work finished|finished|on time|Mark project completed|Tasks in this project/);
});
