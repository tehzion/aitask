import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

type Who = 'pm' | 'hod' | 'staff';

const seed = async (page: Page, who: Who, locale: 'en' | 'zh' = 'en') => {
  await page.goto('/login');
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  await page.evaluate(async ({ role, lang }) => {
    localStorage.setItem('aitask:locale', lang);
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const state = useStore.getState();
    const pm = state.users.find(user => user.role === 'Project Manager' && !user.isSuperAdmin)!;
    const hod = state.users.find(user => user.role === 'HOD')!;
    const staff = state.users.find(user => user.role === 'Staff' && (user.departments || []).includes('Designer'))!;
    for (const user of [pm, hod, staff]) {
      enablePasswordResetBypass(user.id);
      localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${user.id}`, 'acknowledged');
    }
    const actor = role === 'pm' ? pm : role === 'hod' ? hod : staff;
    const iso = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();
    // Calendar dates in the browser's own time zone, as the app reads them.
    const ymd = (offset: number) => new Date(Date.now() + offset * 86_400_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    const base = { ...state.tasks[0], clientId: 'manage-co', clientName: 'Manage Co', projectId: 'manage-project', projectName: 'Manage project', department: 'Designer',
      createdBy: pm.id, assignedBy: pm.id, assignedTo: staff.id, responsibleHodId: hod.id, serviceType: 'Design', priority: 'Medium', startDate: '2026-01-01',
      comments: [], approvalHistory: [], workHistory: [], workState: {}, revisionCount: 0, visibility: 'internal', clientApprovalStatus: 'Pending', approvalMode: 'hod', isCompleted: false, completedAt: undefined };
    useStore.setState({
      currentUser: { ...actor, mustResetPassword: false },
      clients: [{ id: 'manage-co', clientName: 'Manage Co', createdBy: pm.id, createdAt: '', updatedAt: '' }] as never,
      projects: [{ id: 'manage-project', clientId: 'manage-co', clientName: 'Manage Co', projectName: 'Manage project', createdBy: pm.id, projectManagerIds: [pm.id], hodMemberIds: [hod.id],
        staffMemberIds: [staff.id], includedRevisions: 2, services: ['Design'], startDate: '2026-01-01', deadline: '' }] as never,
      tasks: [
        { ...base, id: 'u-start', title: 'Start me', status: 'Pending', dueDate: ymd(1), updatedAt: iso(-0.1) },
        { ...base, id: 'u-quiet', title: 'Gone quiet', status: 'In Progress', dueDate: ymd(0), updatedAt: iso(-4) },
        { ...base, id: 'u-fine', title: 'Plenty of time', status: 'In Progress', dueDate: ymd(10), updatedAt: iso(-0.1) },
        { ...base, id: 'u-review', title: 'Ready for review', status: 'Waiting Approval', dueDate: ymd(4), workState: { reviewRequestedBy: staff.id, reviewRequestedAt: iso(-1) } },
      ],
      notifications: [],
      backend: { ...state.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
    });
  }, { role: who, lang: locale });
};


test('a PM sees at-risk work flagged early, filters to it, and reads each person\'s load', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage?tab=active');
  const panel = page.getByRole('tabpanel');
  await expect(panel).toContainText('Start me');
  await expect(panel.getByRole('article').filter({ hasText: 'Start me' })).toContainText('At risk: not started yet');
  await expect(panel.getByRole('article').filter({ hasText: 'Gone quiet' })).toContainText('At risk: no update for 2 days');
  await expect(panel.getByRole('article').filter({ hasText: 'Plenty of time' })).not.toContainText('At risk');

  const filter = page.getByRole('button', { name: /Show only at-risk work/ });
  await expect(filter).toContainText('(2)');
  await filter.click();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(panel).toContainText('Start me');
  await expect(panel).toContainText('Gone quiet');
  await expect(panel).not.toContainText('Plenty of time');

  const team = page.getByRole('complementary', { name: 'Companies and team' });
  await expect(team).toContainText('4 open');
  await expect(team).toContainText('2 at risk');
  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations.map(item => item.id)).toEqual([]);

  await filter.click();
  await team.getByRole('button', { name: /^Show work for / }).click();
  await expect(page.getByRole('searchbox', { name: 'Search task, company or person' })).not.toHaveValue('');
});

test('a PM starts a brief from the service checklist without losing what was typed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage');
  await page.getByRole('button', { name: 'New task' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Additional details').click();
  const must = dialog.getByLabel('Must include');
  await must.fill('Use the summer promo');
  await dialog.getByRole('button', { name: 'Add checklist for this service' }).click();
  await expect(must).toHaveValue('Use the summer promo\nSize and format: \nColours and fonts: \nLogo and brand assets: \nText to include: ');
  // A second tap adds nothing new.
  await dialog.getByRole('button', { name: 'Add checklist for this service' }).click();
  await expect(must).toHaveValue('Use the summer promo\nSize and format: \nColours and fonts: \nLogo and brand assets: \nText to include: ');
});

test('an HOD uses quick replies for a revision note and keeps their own', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'hod');
  await page.goto('/manage?taskId=u-review');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Request revision' }).click();
  const note = dialog.getByLabel('Revision note (optional)');
  await dialog.getByRole('button', { name: 'There are wording or spelling mistakes to fix.' }).click();
  await expect(note).toHaveValue('There are wording or spelling mistakes to fix.');

  await note.fill('Keep the logo clear of the edge');
  await dialog.getByRole('button', { name: 'Save as quick reply' }).click();
  await expect(dialog.getByRole('button', { name: 'Keep the logo clear of the edge', exact: true })).toBeVisible();

  // It is still there next time, and can be removed.
  await page.reload();
  await page.goto('/manage?taskId=u-review');
  const again = page.getByRole('dialog');
  await again.getByRole('button', { name: 'Request revision' }).click();
  await expect(again.getByRole('button', { name: 'Keep the logo clear of the edge', exact: true })).toBeVisible();
  await again.getByRole('button', { name: 'Remove saved reply: Keep the logo clear of the edge' }).click();
  await expect(again.getByRole('button', { name: 'Keep the logo clear of the edge', exact: true })).toHaveCount(0);
});

test('Chinese PM sees the at-risk wording and team load translated', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm', 'zh');
  await page.goto('/manage?tab=active');
  await expect(page.getByRole('tabpanel')).toContainText('有风险：尚未开始');
  await expect(page.getByRole('complementary', { name: '公司和团队' })).toContainText('2 项有风险');
  await expect(page.getByRole('button', { name: /只看有风险的工作/ })).toBeVisible();
});

test('Manage work with at-risk filter and team cards fits a 320px phone in Chinese dark mode', async ({ page }) => {
  await seed(page, 'pm', 'zh');
  await page.evaluate(() => localStorage.setItem('aitask-color-theme', 'dark'));
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/manage?tab=active');
  await expect(page.getByRole('button', { name: /只看有风险的工作/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations.map(item => item.id)).toEqual([]);
});

test('a PM updates the due date of several tasks at once and sees how many were saved', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage?tab=active');
  await page.getByRole('button', { name: 'Select tasks' }).click();
  const bar = page.getByRole('group', { name: 'Update several tasks' });
  await expect(bar).toBeVisible();
  await page.getByRole('checkbox', { name: 'Select: Start me' }).check();
  await page.getByRole('checkbox', { name: 'Select: Gone quiet' }).check();
  await expect(bar.getByRole('status')).toContainText('2 selected');

  const target = await page.evaluate(() => new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10));
  await bar.getByLabel('New due date').fill(target);
  await bar.getByRole('button', { name: 'Change due date' }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm).toContainText(`Move 2 tasks to ${target}?`);
  await confirm.getByRole('button', { name: 'Change due date' }).click();
  await expect(bar.getByText('2 of 2 updated.')).toBeVisible();

  const dates = await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    return Object.fromEntries(useStore.getState().tasks.map(task => [task.id, task.dueDate]));
  });
  expect(dates['u-start']).toBe(target);
  expect(dates['u-quiet']).toBe(target);
  expect(dates['u-fine']).not.toBe(target);
  // They are no longer at risk, so the early warning clears.
  await bar.getByRole('button', { name: 'Done selecting' }).click();
  await expect(page.getByRole('button', { name: /Show only at-risk work/ })).toHaveCount(0);
});

test('a PM reassigns several tasks together', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage?tab=active');
  await page.getByRole('button', { name: 'Select tasks' }).click();
  const bar = page.getByRole('group', { name: 'Update several tasks' });
  await page.getByRole('checkbox', { name: 'Select: Start me' }).check();
  await page.getByRole('checkbox', { name: 'Select: Plenty of time' }).check();
  const select = bar.getByRole('combobox', { name: 'Assign to…' });
  const current = await page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().tasks.find(task => task.id === 'u-quiet')!.assignedTo);
  const values = (await select.locator('option').evaluateAll(nodes => nodes.map(node => (node as HTMLOptionElement).value))).filter(value => value && value !== current);
  test.skip(values.length === 0, 'The demo data has no second Designer to hand work to.');
  await select.selectOption(values[0]);
  const chosenId = values[0];
  await bar.getByRole('button', { name: 'Reassign' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reassign' }).click();
  await expect(bar.getByText('2 of 2 updated.')).toBeVisible();
  const owners = await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    return Object.fromEntries(useStore.getState().tasks.map(task => [task.id, task.assignedTo]));
  });
  expect(owners['u-start']).toBe(chosenId);
  expect(owners['u-fine']).toBe(chosenId);
  expect(owners['u-quiet']).not.toBe(chosenId);
});

test('bulk selection is only offered where there is something left to change', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage?tab=completed');
  await expect(page.getByRole('button', { name: 'Select tasks' })).toHaveCount(0);
  await page.goto('/manage?tab=active');
  await expect(page.getByRole('button', { name: 'Select tasks' })).toBeVisible();
});

test('Chinese bulk bar is translated', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm', 'zh');
  await page.goto('/manage?tab=active');
  await page.getByRole('button', { name: '选择任务' }).click();
  const bar = page.getByRole('group', { name: '批量更新任务' });
  await expect(bar).toContainText('已选 0 项');
  await expect(bar.getByRole('button', { name: '修改截止日期' })).toBeVisible();
  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations.map(item => item.id)).toEqual([]);
});

test('a PM gives a reason when moving a due date, and the bulk bar can do the same', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage?taskId=u-fine');
  await page.getByRole('button', { name: 'Edit task' }).click();
  const editor = page.getByRole('dialog');
  await editor.getByRole('button', { name: 'Edit', exact: true }).click();
  const due = editor.getByLabel('Due Date');
  const original = await due.inputValue();
  const moved = await page.evaluate(value => new Date(new Date(value).getTime() + 5 * 86_400_000).toISOString().slice(0, 10), original);
  await expect(editor.getByLabel('Reason for the new date (the client will see it)')).toHaveCount(0);
  await due.fill(moved);
  await editor.getByLabel('Reason for the new date (the client will see it)').fill('Client sent the files late');
  await editor.getByRole('button', { name: 'Save Changes' }).click();
  await expect.poll(() => page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().tasks.find(task => task.id === 'u-fine')?.dateChange?.reason)).toBe('Client sent the files late');
  const change = await page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().tasks.find(task => task.id === 'u-fine')?.dateChange);
  expect(change).toMatchObject({ from: original, reason: 'Client sent the files late' });

  await page.goto('/manage?tab=active');
  await page.getByRole('button', { name: 'Select tasks' }).click();
  const bar = page.getByRole('group', { name: 'Update several tasks' });
  await page.getByRole('checkbox', { name: 'Select: Start me' }).check();
  const target = await page.evaluate(() => new Date(Date.now() + 15 * 86_400_000).toISOString().slice(0, 10));
  await bar.getByLabel('New due date').fill(target);
  await bar.getByLabel('Reason for the new date (the client will see it)').fill('Waiting for approval');
  await bar.getByRole('button', { name: 'Change due date' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Change due date' }).click();
  await expect(bar.getByText('1 of 1 updated.')).toBeVisible();
  const bulk = await page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().tasks.find(task => task.id === 'u-start')?.dateChange);
  expect(bulk).toMatchObject({ reason: 'Waiting for approval' });
});

test('the assignee list shows each person\'s current load', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.goto('/manage?tab=active');
  await page.getByRole('button', { name: 'Select tasks' }).click();
  await page.getByRole('checkbox', { name: 'Select: Start me' }).check();
  const options = await page.getByRole('group', { name: 'Update several tasks' }).getByRole('combobox', { name: 'Assign to…' }).locator('option').allTextContents();
  expect(options.some(label => /· \d+ open/.test(label))).toBe(true);
});

test('the Today summary counts what needs attention, links to it, and can be hidden for the day', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const ymd = (offset: number) => new Date(Date.now() + offset * 86_400_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    useStore.setState(state => ({ tasks: [...state.tasks, { ...state.tasks[0], id: 'u-late', title: 'Already late', status: 'In Progress', dueDate: ymd(-4), updatedAt: new Date().toISOString() }] }));
  });
  await page.goto('/manage?tab=active');
  const digest = page.getByRole('region', { name: 'Today' });
  await expect(digest).toBeVisible();
  await expect(digest.getByRole('link', { name: '1 overdue' })).toBeVisible();
  await expect(digest.getByRole('link', { name: '2 at risk' })).toBeVisible();
  await expect(digest.getByRole('list', { name: 'Most urgent' }).getByRole('button').first()).toContainText('Already late');
  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations.map(item => item.id)).toEqual([]);

  await digest.getByRole('link', { name: '1 overdue' }).click();
  await expect(page).toHaveURL(/filter=overdue/);
  const panel = page.getByRole('tabpanel');
  await expect(panel).toContainText('Already late');
  await expect(panel).not.toContainText('Start me');
  await expect(page.getByRole('button', { name: /Show only overdue work/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /Show only overdue work/ }).click();
  await expect(page).not.toHaveURL(/filter=/);

  await page.getByRole('region', { name: 'Today' }).getByRole('button', { name: 'Hide today’s summary' }).click();
  await expect(page.getByRole('region', { name: 'Today' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Today' })).toHaveCount(0);
});

test('the Today summary is calm when nothing needs attention, and translated', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seed(page, 'pm', 'zh');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState(state => ({ tasks: state.tasks.filter(task => task.id === 'u-fine') }));
  });
  await page.goto('/manage?tab=active');
  await expect(page.getByRole('region', { name: '今天' })).toContainText('今天没有需要您关注的事项。');
});
