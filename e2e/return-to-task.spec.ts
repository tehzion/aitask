import { expect, test, type Locator, type Page } from '@playwright/test';

const signIn = async (page: Page, username: string) => {
  await page.goto('/login');
  await page.getByLabel('Email or username').fill(username);
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(url => !url.pathname.startsWith('/login'));
  if (page.url().endsWith('/settings')) await page.getByRole('button', { name: 'Continue for now' }).click();
  const notice = page.getByRole('button', { name: 'Happy working' });
  await notice.waitFor({ timeout: 10_000 }).then(() => notice.click()).catch(() => undefined);
};
const scrollTop = (page: Page) => page.locator('#main-content').evaluate(main => main.scrollTop);

/** Opens a task, leaves it, and expects the same place with the keyboard back on what opened it. */
const opensAndReturns = async (page: Page, opener: Locator, leave: () => Promise<unknown>) => {
  await opener.scrollIntoViewIfNeeded();
  const url = page.url();
  const before = await scrollTop(page);
  await opener.click();
  await expect(page).toHaveURL(/taskId=/);
  await expect(page.getByRole('dialog').filter({hasText:/Task details, status, dates, links and comments|Attachments and links/})).toBeVisible();
  await leave();
  await expect(page).toHaveURL(url);
  await expect(opener).toBeFocused();
  await expect(opener).toBeInViewport();
  await expect.poll(async () => Math.abs(await scrollTop(page) - before)).toBeLessThanOrEqual(2);
  return before;
};
const closeTask = (page: Page) => () => page.keyboard.press('Escape');

for (const [device, viewport] of [['desktop', { width: 1280, height: 720 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`closing a task opened from the calendar returns to that task on ${device}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await signIn(page, 'Boss Koo');
    await page.evaluate(async () => {
      const { useStore } = await import('/src/store/index.ts');
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const { tasks, users } = useStore.getState();
      const staff = users.find(user => user.name === 'Staff Demo')!;
      const base = tasks.find(task => !task.isCompleted)!;
      useStore.setState({ tasks: [...tasks, ...Array.from({ length: 14 }, (_, index) => ({
        ...base, id: `return-${index}`, title: `Return check ${index + 1}`, assignedTo: staff.id, startDate: today, dueDate: today,
      }))] });
    });
    await page.goto('/calendar');
    const assignee = page.getByRole('combobox', { name: 'Assignee' });
    if (!await assignee.isVisible()) await page.getByRole('button', { name: /^Filters/ }).click();
    await assignee.selectOption({ label: 'Staff Demo' });
    await page.getByRole('button', { name: /^Show all/ }).click();
    const link = page.locator('#main-content a[href*="taskId=return-13"]').first();
    const before = await opensAndReturns(page, link, closeTask(page));
    expect(before).toBeGreaterThan(0);
    await expect(page.getByText(/^Showing:/)).toContainText('Staff Demo');
    // The browser's own Back button keeps the place too.
    await opensAndReturns(page, link, () => page.goBack());
  });
}

test('closing a task opened from a teammate\'s list returns to that list', async ({ page }) => {
  await signIn(page, 'Boss Koo');
  await page.getByRole('tab', { name: 'Team workload' }).click();
  await page.getByRole('button', { name: 'View Staff Demo workload' }).click();
  const list = page.getByRole('dialog', { name: 'Staff Demo' });
  await opensAndReturns(page, list.locator('a[href*="taskId="]').last(), closeTask(page));
  await expect(list).toBeVisible();
  // Leaving for another page and coming back is a new visit.
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  const menu = page.getByRole('navigation').first();
  await menu.getByRole('link', { name: 'Calendar' }).click();
  await menu.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
});

test('closing a task opened from a project returns to that project\'s tasks', async ({ page }) => {
  await signIn(page, 'Boss Koo');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { tasks, projects } = useStore.getState();
    const project = projects.find(item => item.projectName === 'Website Revamp')!;
    useStore.setState({ projects: [project], tasks: tasks.map((task, index) => index ? task : { ...task, projectId: project.id, status: 'In Progress', isCompleted: false }) });
  });
  await page.goto('/projects');
  await page.getByRole('button', { name: 'Details', exact: true }).first().click();
  await page.getByRole('button', { name: 'Open project', exact: true }).first().click();
  const project = page.getByRole('dialog').filter({ has: page.getByRole('tab', { name: 'Milestones' }) });
  await project.getByRole('tab', { name: 'Tasks', exact: true }).click();
  await opensAndReturns(page, project.locator('a[href*="taskId="]').first(), closeTask(page));
  // The company it was opened from is still open behind it.
  await project.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'EcoLife' })).toBeVisible();
});

test('Back closes a task opened from All work and keeps the list', async ({ page }) => {
  await signIn(page, 'Project Manager Demo');
  await page.goto('/notifications');
  await page.locator('nav a[href="/tasks"]').first().click();
  await page.getByPlaceholder('Search visible work').fill('UrbanEats');
  await expect(page).toHaveURL(/\/tasks\?search=UrbanEats$/);
  const opener = page.locator('#all-work-panel [data-opens-task]').first();
  await opensAndReturns(page, opener, () => page.goBack());
  // Closing leaves nothing behind in history: the next Back leaves the list.
  await opensAndReturns(page, opener, closeTask(page));
  await opensAndReturns(page, opener, closeTask(page));
  await page.goBack();
  await expect(page).toHaveURL(/\/notifications$/);
});

test('closing a task opened from a staff home returns to the chosen tab', async ({ page }) => {
  await signIn(page, 'Staff Demo');
  const tabs = page.getByRole('tablist', { name: 'Staff work queue' });
  await expect(tabs).toBeVisible({ timeout: 20_000 });
  // The demo tasks have fixed dates, so which tabs hold work depends on the day.
  // Keep one task to do now and one for later, whatever today is.
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { currentUser, tasks } = useStore.getState();
    const ahead = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const [now, later] = tasks.filter(task => task.assignedTo === currentUser!.id && !task.isCompleted);
    const plain = { revisionCount: 0, workState: undefined, predecessorTaskIds: [], dueDate: ahead };
    useStore.setState({ tasks: tasks.map(task => task.id === now.id ? { ...task, ...plain, status: 'In Progress' }
      : task.id === later.id ? { ...task, ...plain, status: 'Pending' } : task) });
  });
  const other = tabs.getByRole('tab', { selected: false }).filter({ hasNotText: /\D0$/ }).first();
  await expect(other).toContainText('Up next');
  const name = (await other.textContent())!;
  await other.click();
  await opensAndReturns(page, page.locator('#staff-queue-panel [data-opens-task]').first(), closeTask(page));
  await expect(tabs.getByRole('tab', { selected: true })).toHaveText(name);
});

test('closing a delivery step returns to that month on the company page', async ({ page }) => {
  await signIn(page, 'Boss Koo');
  const address = await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { tasks, deliverables, serviceCycles } = useStore.getState();
    const deliverable = deliverables.find(item => serviceCycles.some(cycle => cycle.id === item.cycleId && cycle.status === 'Published'))!;
    const cycle = serviceCycles.find(item => item.id === deliverable.cycleId)!;
    useStore.setState({ tasks: tasks.map((task, index) => index ? task : {
      ...task, title: 'Return step', clientId: cycle.clientId, serviceCycleId: cycle.id, deliverableId: deliverable.id, status: 'In Progress', isCompleted: false,
    }) });
    return `/clients/${encodeURIComponent(cycle.clientId)}?tab=delivery&cycleId=${encodeURIComponent(cycle.id)}`;
  });
  await page.goto(address);
  // A long chain of steps starts folded; it must still be open after coming back.
  await page.locator('summary').filter({ hasText: 'Return step' }).click();
  await opensAndReturns(page, page.getByRole('link', { name: 'Return step' }).first(), closeTask(page));
});
