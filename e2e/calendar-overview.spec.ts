import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const dismissOverlays = async (page: Page) => {
  const continueButton = page.getByRole('button', { name: 'Continue for now' });
  if (await continueButton.isVisible().catch(() => false)) await continueButton.click().catch(() => undefined);
  const releaseClose = page.getByRole('button', { name: 'Happy working' });
  await releaseClose.waitFor({ state: 'visible', timeout: 15_000 }).then(() => releaseClose.click()).catch(() => undefined);
  if (await releaseClose.isVisible().catch(() => false)) {
    await releaseClose.click().catch(() => undefined);
    await expect(releaseClose).toBeHidden({ timeout: 5_000 }).catch(() => undefined);
  }
};

const signInAs = async (page: Page, username: string) => {
  await page.goto('/login');
  const demoAccount = page.getByRole('button', { name: `Use ${username}` });
  if (await demoAccount.count()) {
    await demoAccount.click();
  } else {
    await page.getByLabel('Email or username').fill(username);
  }
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(url => !url.pathname.startsWith('/login'));
  if (/\/settings$/.test(page.url())) {
    const continueButton = page.getByRole('button', { name: 'Continue for now' });
    await expect(continueButton).toBeVisible();
    await continueButton.click();
  }
  await dismissOverlays(page);
};

const expectNoHorizontalOverflow = async (page: Page, context: string) => {
  await expect.poll(
    () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    { message: `${context} should not overflow horizontally` },
  ).toBe(true);
};

test.describe('Calendar overview and navigation', () => {
  test('shows Sunday tasks and allows selecting Sunday in month and week views', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-04T12:00:00'));
    await signInAs(page, 'Boss Koo');
    await page.evaluate(async () => {
      const { useStore } = await import('/src/store/index.ts');
      const state = useStore.getState();
      useStore.setState({ tasks: [{ ...state.tasks[0], id: 'sunday-test', title: 'Sunday calendar task', startDate: '2026-11-08', dueDate: '2026-11-08' }, ...state.tasks] });
    });
    await page.goto('/calendar');
    const sunday = page.locator('[data-calendar-date="2026-11-08"]');
    await expect(sunday).toBeVisible();
    await expect(page.getByRole('group', { name: /Sunday calendar task/ })).toBeVisible();
    await sunday.getByRole('button', { name: /Select date/ }).click();
    await expect(page.locator('#calendar-selected-day-title')).toContainText('Sunday');
    await sunday.getByRole('button', { name: /Select date/ }).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('[data-calendar-date="2026-11-07"] button[aria-current="date"]')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(sunday.locator('button[aria-current="date"]')).toBeFocused();
    await page.getByRole('button', { name: 'Week', exact: true }).click();
    await expect(page.locator('[data-calendar-date="2026-11-08"]')).toBeVisible();
    await expect(page.getByRole('group', { name: /Sunday calendar task/ })).toBeVisible();
  });

  test('month counters exclude earlier and later work and clip cross-month tasks', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-10T12:00:00'));
    await signInAs(page, 'Project Manager Demo');
    await page.goto('/calendar');
    await page.evaluate(async () => {
      const { useStore } = await import('/src/store/index.ts');
      const { tasks, currentUser } = useStore.getState();
      const base = { ...tasks[0], projectId: undefined, clientId: 'co', clientName: 'Calendar Co', createdBy: currentUser!.id, assignedTo: currentUser!.id, status: 'Pending', isCompleted: false };
      useStore.setState({ tasks: [
        { ...base, id: 'old', title: 'November only', startDate: '2026-11-30', dueDate: '2026-11-30' },
        { ...base, id: 'cross', title: 'Across month boundary', startDate: '2026-11-30', dueDate: '2026-12-02' },
        { ...base, id: 'now', title: 'December only', startDate: '2026-12-10', dueDate: '' },
        { ...base, id: 'future', title: 'January only', startDate: '2027-01-01', dueDate: '2027-01-01' },
      ] });
    });
    const total = page.locator('[data-calendar-filter="all"]');
    const prior = page.locator('[data-calendar-date="2026-11-30"]');
    const span = page.getByRole('group', { name: /Across month boundary/ });
    await expect(total).toHaveAttribute('aria-label', 'Overall: 2');
    await expect(page.getByRole('group', { name: /November only|January only/ })).toHaveCount(0);
    await expect(span).toHaveCSS('grid-column-start', '2');
    await expect(page.locator('[data-calendar-filter="overdue"]')).toHaveAttribute('aria-label', 'Overdue: 1');
    await expect(page.locator('[data-calendar-filter="no-due-date"]')).toHaveAttribute('aria-label', 'No due date: 1');

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(prior.locator('[aria-label^="1 task"]')).toHaveCount(0);
    await prior.getByRole('button', { name: /Select date/ }).click();
    await expect(total).toHaveAttribute('aria-label', 'Overall: 2');
    await expect(page.getByRole('link', { name: 'November only', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Next month' }).click();
    await page.getByRole('button', { name: 'Next month' }).click();
    await expect(total).toHaveAttribute('aria-label', 'Overall: 1');
    await expectNoHorizontalOverflow(page, 'Calendar month totals');
  });

  test('PM stays on the chosen person across months, tasks, pages and a refresh', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-04T12:00:00'));
    await signInAs(page, 'Project Manager Demo');
    await page.goto('/calendar');
    await page.evaluate(async () => {
      const { useStore } = await import('/src/store/index.ts');
      const { tasks, users, currentUser } = useStore.getState();
      const staff = users.find(user => user.name === 'Staff Demo')!;
      const otherPm = { ...currentUser!, id: 'other-pm', authUserId: undefined, name: 'Other PM', email: 'other-pm@example.test', username: 'other-pm', isSuperAdmin: false };
      const base = { ...tasks[0], projectId: undefined, isCompleted: false, clientId: 'alpha', clientName: 'Alpha Co' };
      useStore.setState({ users: [...users, otherPm], tasks: [
        // Only the other PM's task: it is in the calendar for November alone.
        { ...base, id: 'nov-staff', title: 'November staff work', createdBy: 'other-pm', assignedBy: 'other-pm', assignedTo: staff.id, startDate: '2026-11-04', dueDate: '2026-11-04' },
        { ...base, id: 'jan-pm', title: 'January PM work', createdBy: currentUser!.id, assignedTo: currentUser!.id, startDate: '2027-01-12', dueDate: '2027-01-12' },
        { ...base, id: 'nov-pm', title: 'November PM work', createdBy: currentUser!.id, assignedTo: currentUser!.id, startDate: '2026-11-05', dueDate: '2026-11-05' },
      ] });
    });
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    const assignee = page.getByRole('combobox', { name: 'Assignee' });
    await assignee.selectOption({ label: 'Staff Demo' });
    const showing = page.locator('[data-calendar-showing]');
    await expect(showing).toContainText('Staff Demo');
    await expect(page.getByRole('group', { name: /November staff work/ })).toBeVisible();
    await expect(page.getByRole('group', { name: /November PM work/ })).toHaveCount(0);

    // Two months on, this person has nothing: still them, not everyone.
    await page.getByRole('button', { name: 'Next month' }).click();
    await page.getByRole('button', { name: 'Next month' }).click();
    await expect(assignee.locator('option:checked')).toHaveText('Staff Demo');
    await expect(showing).toContainText('No tasks this month');
    await expect(page.getByRole('group', { name: /January PM work/ })).toHaveCount(0);

    // Another page and back, then a refresh: same person, same month.
    await page.evaluate(() => { history.pushState({}, '', '/reports'); dispatchEvent(new PopStateEvent('popstate')); });
    await expect(showing).toHaveCount(0);
    await page.goBack();
    await expect(showing).toContainText('Staff Demo');
    await expect(page.locator('[data-calendar-date="2027-01-12"]')).toBeVisible();
    await page.reload();
    await expect(showing).toContainText('Staff Demo');
    await expect(page.locator('[data-calendar-date="2027-01-12"]')).toBeVisible();

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(showing).toBeVisible();
    await expectNoHorizontalOverflow(page, 'Calendar with a chosen person');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(showing).toHaveCount(0);
  });

  test('PM combines company and assignee filters across desktop and mobile', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-04T12:00:00'));
    await signInAs(page, 'Project Manager Demo');
    await page.goto('/calendar');
    await page.evaluate(async () => {
      const { useStore } = await import('/src/store/index.ts');
      const { tasks, users, currentUser } = useStore.getState();
      const staff = users.find(user => user.name === 'Staff Demo')!;
      const boss = users.find(user => user.name === 'Boss Koo')!;
      const base = { ...tasks[0], projectId: undefined, createdBy: currentUser!.id, startDate: '2026-11-04', dueDate: '2026-11-04' };
      useStore.setState({ tasks: [
        { ...base, id: 'alpha-staff', title: 'Alpha staff work', clientId: 'alpha', clientName: 'Alpha Co', assignedTo: staff.id },
        { ...base, id: 'alpha-pm', title: 'Alpha PM work', clientId: undefined, clientName: 'ALPHA CO', assignedTo: currentUser!.id },
        { ...base, id: 'beta-staff', title: 'Beta staff work', clientId: 'beta', clientName: 'Beta Co', assignedTo: staff.id },
        { ...base, id: 'foreign-staff', title: 'Another portfolio task', clientId: 'foreign', clientName: 'Another Company', assignedTo: staff.id, createdBy: boss.id },
      ] });
    });

    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    const company = page.getByRole('combobox', { name: 'Company' });
    const assignee = page.getByRole('combobox', { name: 'Assignee' });
    const overall = page.locator('[data-calendar-filter="all"]');
    await expect(overall).toHaveAttribute('aria-label', 'Overall: 3');
    await expect(company.getByRole('option', { name: 'Another Company' })).toHaveCount(0);
    await company.selectOption({ label: 'Alpha Co' });
    await expect(overall).toHaveAttribute('aria-label', 'Overall: 2');
    await expect(page.getByRole('group', { name: /Beta staff work/ })).toHaveCount(0);
    await assignee.selectOption({ label: 'Staff Demo' });
    await expect(overall).toHaveAttribute('aria-label', 'Overall: 1');
    await expect(page.getByRole('group', { name: /Alpha PM work/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Alpha staff work', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Week', exact: true }).click();
    await expect(page.getByRole('group', { name: /Alpha staff work/ })).toBeVisible();
    await expect(page.getByRole('group', { name: /Alpha PM work/ })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoHorizontalOverflow(page, 'PM Calendar filters');
    await expect(assignee).toBeVisible();
    // A chosen filter stays visible in the button after the panel is closed.
    await page.getByRole('button', { name: 'Filters · 2', exact: true }).click();
    await expect(assignee).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(overall).toHaveAttribute('aria-label', 'Overall: 3');
  });

  test('keeps role-scoped calendar scanning usable across desktop and mobile', async ({ page }) => {
    test.setTimeout(180_000);
    await page.clock.setFixedTime(new Date('2026-11-04T12:00:00'));

    for (const role of [
      { username: 'Boss Koo', heading: 'Team Calendar' },
      { username: 'Staff Demo', heading: 'Team Calendar' },
      { username: 'Account Demo', heading: 'Team Calendar', teamCalendar: true },
      { username: 'UrbanEats Client Demo', heading: 'Delivery Schedule', client: true },
    ]) {
      await signInAs(page, role.username);

      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 390, height: 844 },
        { width: 320, height: 700 },
        { width: 414, height: 896 },
      ]) {
        await page.setViewportSize(viewport);
        await page.goto('/calendar');
        await expect(page.getByRole('heading', { name: role.heading, level: 1 })).toBeVisible();
        if (viewport.width === 1280) {
          await page.evaluate(async teamCalendar => {
            const { useStore } = await import('/src/store/index.ts');
            const { currentUser, users } = useStore.getState();
            const actor = teamCalendar
              ? { ...currentUser!, permissions: { ...currentUser?.permissions, viewAllTasks: true } }
              : currentUser!;
            const assignee = teamCalendar ? users.find(user => user.name === 'Staff Demo')! : actor;
            useStore.setState({
              currentUser: actor,
              users: users.map(user => user.id === actor.id ? actor : user),
              tasks: [{
                id: 'role-calendar-task',
                title: 'Visible calendar work',
                clientName: actor.companyName || 'Role Test Company',
                createdBy: assignee.id,
                assignedTo: assignee.id,
                department: 'Designer',
                serviceType: 'Design',
                description: '',
                startDate: '2026-11-04',
                dueDate: '2026-11-04',
                status: 'Pending',
                visibility: 'client-visible',
                priority: 'Medium',
                completionPercentage: 0,
                isCompleted: false,
                clientApprovalStatus: 'Pending',
                revisionCount: 0,
                isRecurring: false,
              }],
            });
          }, Boolean(role.teamCalendar));
          await expect(page.locator('[data-calendar-filter="all"]')).toHaveAttribute('aria-label', 'Overall: 1');
          // Team members (PMs, HODs, staff) can narrow the calendar to a company or assignee.
          if (!role.client) {
            const filters = page.getByRole('button', { name: 'Filters', exact: true });
            await filters.click();
            await expect(page.getByRole('group', { name: 'Task filters', exact: true })).toHaveCount(1);
            await filters.click();
            await expect(page.getByRole('group', { name: 'Task filters', exact: true })).toHaveCount(0);
          }
        }
        if (role.client) await expect(page.getByRole('button', { name: 'Filters', exact: true })).toHaveCount(0);
        await expect(page.locator('[data-calendar-filter]')).toHaveCount(6);
        await expect(page.locator('[data-calendar-filter="all"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('main span[role="button"]')).toHaveCount(0);
        await expectNoHorizontalOverflow(page, `${role.username} ${viewport.width}px Calendar`);

        const dateButton = page.locator('main button[aria-label^="Select date"]').first();
        await dateButton.focus();
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('main button[aria-current="date"]')).toBeFocused();

        await page.locator('[data-calendar-filter="overdue"]').click();
        await expect(page.locator('[data-calendar-filter="overdue"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('[data-calendar-filter="all"]')).toHaveAttribute('aria-pressed', 'false');
        await page.locator('[data-calendar-filter="all"]').click();
        await expect(page.locator('[data-calendar-filter="all"]')).toHaveAttribute('aria-pressed', 'true');

        if (viewport.width < 768) {
          const selectedDayBox = await page.locator('#calendar-selected-day-title').boundingBox();
          const calendarGridBox = await page.locator('#calendar-grid-title').boundingBox();
          // The calendar comes first on phones, on the first screen, with the selected day right under it.
          expect(calendarGridBox?.y ?? Infinity).toBeLessThan(viewport.height * 0.6);
          expect(calendarGridBox?.y ?? Infinity).toBeLessThan(selectedDayBox?.y ?? -Infinity);
        }

        const axeResults = await new AxeBuilder({ page }).include('main').analyze();
        expect(axeResults.violations, `${role.username} ${viewport.width}px Calendar: ${axeResults.violations.map(item => item.id).join(', ')}`).toEqual([]);
      }

      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto('/calendar');
      await page.getByRole('button', { name: 'Logout' }).click();
    }
  });

  test('localizes Calendar controls and keeps the dark reduced-motion surface accessible', async ({ page }) => {
    test.setTimeout(90_000);
    await signInAs(page, 'Staff Demo');
    await page.evaluate(() => {
      localStorage.setItem('aitask:locale', 'zh');
      localStorage.setItem('aitask-color-theme', 'dark');
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.goto('/calendar');

    await expect(page.getByRole('heading', { name: '团队日历', level: 1 })).toBeVisible();
    await expect(page.locator('[data-calendar-filter="all"]')).toHaveAttribute('aria-label', /总体:/);
    await expect(page.getByRole('button', { name: '今天' })).toBeVisible();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expectNoHorizontalOverflow(page, 'Chinese dark reduced-motion Calendar');

    const axeResults = await new AxeBuilder({ page }).include('main').analyze();
    expect(axeResults.violations, `Chinese dark Calendar: ${axeResults.violations.map(item => item.id).join(', ')}`).toEqual([]);
  });
});
