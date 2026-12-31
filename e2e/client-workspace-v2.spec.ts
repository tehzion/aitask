import { answerAppQuestion } from './appQuestion';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('Client 2.0 is approval-first, mobile-safe, and fails closed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/login');
  // Let the app finish its startup load so seeded state is not overwritten.
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  const seeded = await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const current = useStore.getState();
    const client = current.users.find(user => user.role === 'Client');
    if (!client) throw new Error('Expected a Client demo account');
    const contact = current.users.find(user => user.role === 'Staff') || current.users.find(user => user.role === 'Project Manager')!;
    const reviewTask = {
      id: 'client-v2-review',
      clientName: client.companyName || 'UrbanEats',
      serviceType: 'Design',
      title: 'Approve September campaign',
      description: 'Review the final artwork before publishing.',
      department: 'Designer' as const,
      assignedTo: contact.id,
      createdBy: contact.id,
      startDate: '2026-08-20',
      dueDate: '2026-12-26',
      priority: 'Urgent' as const,
      status: 'Approved',
      completionPercentage: 80,
      isCompleted: false,
      revisionCount: 0,
      clientApprovalStatus: 'Pending' as const,
      isRecurring: false,
      visibility: 'client-visible' as const,
      comments: [],
      approvalHistory: [],
      updatedAt: '2026-08-26T08:00:00.000Z',
      serviceCycleId: undefined as string | undefined,
    };
    const approveTask = {
      ...reviewTask,
      id: 'client-v2-approve',
      title: 'Approve launch artwork',
      dueDate: '2026-10-18',
      approvalHistory: [],
    };
    const foreignTask = { ...reviewTask, id: 'client-v2-foreign', clientName: 'Another Company', title: 'Private foreign delivery' };
    const seededClientId = current.clients.find(item => item.clientName.trim().toLowerCase() === client.companyName?.trim().toLowerCase())?.id;
    const seededCycleId = seededClientId
      ? current.serviceCycles.find(cycle => cycle.clientId === seededClientId && ['Published', 'Completed'].includes(cycle.status))?.id
      : undefined;
    reviewTask.serviceCycleId = seededCycleId;
    approveTask.serviceCycleId = seededCycleId;
    const now = new Date().toISOString();
    const seededPlan = seededClientId ? {
      id: 'e2e-cvp-plan', clientId: seededClientId, clientName: client.companyName || 'UrbanEats',
      name: 'Growth Plan', origin: 'custom' as const, sourcePackageId: undefined, sourcePackageRevision: undefined,
      revision: Math.max(0, ...current.clientPlans.map(plan => plan.revision)) + 1, status: 'Active' as const, currency: 'MYR' as const,
      serviceItems: [{ id: 'e2e-svc', name: 'Short Video', platforms: ['TikTok'], unit: 'video', quantity: 2, unitPriceMinor: 0 }],
      discountType: 'none' as const, discountValue: 0, taxRateBps: 0,
      startDate: '2026-08-01', billingDay: 15, contractEndDate: '2027-08-14',
      createdBy: contact.id, createdAt: now, updatedAt: now,
    } : null;
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${client.id}`, 'acknowledged');
    useStore.setState({
      currentUser: { ...client, mustResetPassword: false },
      tasks: [...current.tasks.filter(task => ![reviewTask.id, approveTask.id, foreignTask.id].includes(task.id)), reviewTask, approveTask, foreignTask],
      clientPlans: seededPlan ? [...current.clientPlans.filter(plan => plan.id !== 'e2e-cvp-plan'), seededPlan] : current.clientPlans,
      backend: { ...current.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
    });
    return { clientId: seededClientId };
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({ users: useStore.getState().users.map(user => user.role === 'Client' ? user : { ...user, name: 'PRIVATE STAFF IDENTITY' }) });
  });
  await expect(page.getByText('PRIVATE STAFF IDENTITY', { exact: true })).toHaveCount(0);
  if (seeded.clientId) await expect(page.getByRole('link', { name: 'See your services' })).toBeVisible();
  const primaryAction = page.getByRole('link', { name: 'Review deliverable' }).first();
  await expect(primaryAction).toBeVisible();
  const primaryBox = await primaryAction.boundingBox();
  expect(primaryBox?.y || 9999).toBeLessThan(844);
  const mobileNav = page.getByRole('navigation', { name: 'Mobile navigation' });
  await expect(mobileNav.getByRole('link', { name: 'Home' })).toBeVisible();
  await expect(mobileNav.getByRole('link', { name: 'Deliveries' })).toBeVisible();
  await expect(mobileNav.getByRole('link', { name: /^Inbox(?:, \d+ unread)?$/ })).toBeVisible();
  await expect(mobileNav.getByRole('button', { name: 'Open more destinations' })).toBeVisible();
  const widths = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
  expect(widths.content).toBeLessThanOrEqual(widths.viewport);

  await page.goto('/tasks?taskId=client-v2-review');
  const focus = page.getByRole('dialog', { name: 'Delivery details' });
  await expect(focus.getByText('PRIVATE STAFF IDENTITY', { exact: true })).toHaveCount(0);
  await expect(focus.getByText('Agency team', { exact: true })).toBeVisible();
  await expect(focus).toBeVisible();
  await expect(focus.getByText('Approve September campaign', { exact: true })).toBeVisible();
  await focus.getByRole('button', { name: 'Request changes' }).click();
  await expect(focus.getByRole('alert')).toHaveText(/Tell the team what needs to change/);
  const decisionNote = focus.getByLabel('Decision note');
  await expect(decisionNote).toBeFocused();
  await expect(decisionNote).toHaveAttribute('aria-invalid', 'true');
  await expect(decisionNote).toHaveAttribute('aria-describedby', /.+/);
  await decisionNote.fill('Please use the approved headline and reduce the logo size.');
  await focus.getByRole('button', { name: 'Request changes' }).click();
  await expect(focus.getByRole('button', { name: 'Request changes' })).toHaveCount(0);
  await expect(focus.getByText('The team is working on your changes. You can review again when they are ready.')).toBeVisible();
  await expect(focus.getByText('Decision history')).toBeVisible();
  await expect(focus.getByText('requested changes', { exact: false })).toBeVisible();
  await focus.getByRole('button', { name: 'Close', exact: true }).click();

  await page.goto('/tasks?taskId=client-v2-approve');
  const approvalFocus = page.getByRole('dialog', { name: 'Delivery details' });
  await expect(approvalFocus.getByText('Approve launch artwork', { exact: true })).toBeVisible();
  await approvalFocus.getByLabel('Decision note').fill('Recover my approval note.');
  await page.keyboard.press('Escape');
  await answerAppQuestion(page, false);
  await expect(approvalFocus).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Restore draft' })).toBeVisible();
  await page.getByRole('button', { name: 'Restore draft' }).click();
  await expect(approvalFocus.getByLabel('Decision note')).toHaveValue('Recover my approval note.');
  await approvalFocus.getByLabel('Decision note').fill('Approved for launch.');
  await approvalFocus.getByRole('button', { name: 'Approve delivery' }).click();
  await expect(approvalFocus.getByText('Client approved. Awaiting PM final completion.')).toBeVisible();
  await expect(approvalFocus.getByText('approved the delivery', { exact: false })).toBeVisible();
  await expect(approvalFocus.getByText('Approved for launch.')).toBeVisible();
  await page.reload();
  const persistedApproval = page.getByRole('dialog', { name: 'Delivery details' });
  await expect(persistedApproval.getByText('Client approved. Awaiting PM final completion.')).toBeVisible();
  await expect(persistedApproval.getByText('approved the delivery', { exact: false })).toHaveCount(1);
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const originalCommit = useStore.getState().commitPendingMutation;
    useStore.setState({ commitPendingMutation: async (...args) => {
      await new Promise(resolve => setTimeout(resolve, 800));
      const result = await originalCommit(...args);
      useStore.setState({ commitPendingMutation: originalCommit });
      return result;
    } });
  });
  await persistedApproval.getByLabel('Share feedback', { exact: true }).fill('First feedback to save.');
  await persistedApproval.getByRole('button', { name: 'Send feedback' }).click();
  await persistedApproval.getByLabel('Share feedback', { exact: true }).fill('Keep this newer feedback draft.');
  await expect(persistedApproval.getByRole('button', { name: 'Send feedback' })).toBeEnabled();
  await expect(persistedApproval.getByLabel('Share feedback', { exact: true })).toHaveValue('Keep this newer feedback draft.');
  await expect(persistedApproval.getByText('First feedback to save.', { exact: true })).toBeVisible();
  await persistedApproval.getByRole('button', { name: 'Close', exact: true }).click();
  await answerAppQuestion(page, true);

  await page.goto('/clients?period=all&taskId=client-v2-approve');
  const trackerFocus = page.getByRole('dialog', { name: 'Delivery details' });
  await expect(trackerFocus.getByText('Client approved. Awaiting PM final completion.')).toBeVisible();
  await expect(trackerFocus.getByText('Approved for launch.')).toBeVisible();
  await trackerFocus.getByRole('button', { name: 'Close', exact: true }).click();

  await page.goto('/tasks?taskId=client-v2-foreign');
  await expect(page.getByText('This delivery is not available for your company.')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Delivery details' })).toHaveCount(0);
  await page.getByRole('button', { name: /Open delivery filters/ }).click();
  const filters = page.getByRole('dialog', { name: 'Filter deliveries' });
  await expect(filters.getByText('All delivery stages')).toBeVisible();
  await expect(filters.getByLabel('Service')).toHaveValue('All');
  await page.keyboard.press('Escape');

  if (seeded.clientId) {
    await page.goto(`/clients/${seeded.clientId}`);
    await expect(page.getByRole('tab', { name: 'Overview' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Deliveries' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Files & updates' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Services' })).toBeVisible();
    await expect(page.getByText(/linked task/i)).toHaveCount(0);
    await expect(page.getByText(/Internal monthly total/i)).toHaveCount(0);
    await page.getByRole('tab', { name: 'Services' }).click();
    await expect(page.getByText('Short Video', { exact: true }).first()).toBeVisible();
    await expect(page.locator('main article').first().getByText(/video/)).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Month', exact: true })).toBeVisible();
    await expect(page.getByRole('tabpanel', { name: 'Services' }).getByText(/Dates covered/)).toBeVisible();
  }

  await page.getByRole('button', { name: '切换为中文' }).click();
  await expect(page.getByRole('link', { name: '全部交付内容' })).toBeVisible();
  if (seeded.clientId) {
    await page.getByRole('tab', { name: '概览' }).click();
    await expect(page.getByText('等待项目经理确认完成', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Needs your review', { exact: true })).toHaveCount(0);
  }
  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations, axe.violations.map(item => `${item.id} (${item.nodes.length})`).join(', ')).toEqual([]);
});

test('Client Deliveries lists only their own shared work and can be searched', async ({ page }) => {
  await page.goto('/login');
  // Let the app finish its startup load so seeded state is not overwritten.
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    const client = state.users.find(user => user.role === 'Client')!;
    const base = state.tasks[0];
    const company = client.companyName!;
    const makeTask = (id: string, extra = {}) => ({ ...base, id, title: id,
      clientName: company, visibility: 'client-visible' as const, dueDate: '',
      status: 'Pending', isCompleted: false, clientApprovalStatus: 'Pending' as const,
      comments: [], approvalHistory: [], ...extra });
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${client.id}`, 'acknowledged');
    useStore.setState({ currentUser: { ...client, mustResetPassword: false },
      tasks: [
        makeTask('Stats awaiting review', { status: 'Completed', isCompleted: true }),
        makeTask('Stats approved', { status: 'Completed', isCompleted: true, clientApprovalStatus: 'Approved' }),
        makeTask('Stats cancelled', { status: 'Cancelled', isCompleted: true }),
        makeTask('Stats private', { visibility: 'internal' }),
        makeTask('Stats foreign', { clientName: 'Foreign company' }),
      ],
      deliverables: [], serviceCycles: [],
      backend: { ...state.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
    });
  });
  await page.goto('/clients?period=all');
  // A client sees their own deliveries here, never the team's tracker.
  await expect(page.getByRole('heading', { name: 'Deliveries', exact: true })).toBeVisible();
  await expect(page.getByLabel('Delivery tracker summary')).toHaveCount(0);
  await expect(page.getByText('Stats awaiting review', { exact: true })).toBeVisible();
  await expect(page.getByText('Stats approved', { exact: true })).toBeVisible();
  await expect(page.getByText('Stats private', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Stats foreign', { exact: true })).toHaveCount(0);
  await page.getByPlaceholder('Search deliveries…').last().fill('Stats approved');
  await expect(page.getByText('Stats awaiting review', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Stats approved', { exact: true })).toBeVisible();
});

test('Client Home counts the entire review queue', async ({ page }) => {
  await page.goto('/login');
  // Let the app finish its startup load so seeded state is not overwritten.
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { getWorkWeekRange } = await import('/src/lib/workWeek.ts');
    const state = useStore.getState();
    const client = state.users.find(user => user.role === 'Client')!;
    const base = state.tasks[0];
    const start = getWorkWeekRange(new Date()).start;
    const due = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
    const completion = new Date(start); completion.setHours(9);
    const approval = new Date(start); approval.setDate(start.getDate() + 1); approval.setHours(10);
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${client.id}`, 'acknowledged');
    const tasks = Array.from({ length: 6 }, (_, index) => ({ ...base,
      id: `Review queue ${index}`, title: `Review queue ${index}`, clientName: client.companyName!,
      visibility: 'client-visible' as const, status: 'Completed', isCompleted: true,
      clientApprovalStatus: 'Pending' as const, dueDate: due, completedAt: completion.toISOString(),
      comments: [], approvalHistory: [],
      // Six separate pieces of work, not six steps of one deliverable.
      deliverableId: undefined, serviceCycleId: undefined,
    }));
    useStore.setState({ currentUser: { ...client, mustResetPassword: false }, deliverables: [],
      tasks: [...tasks, ...Array.from({ length: 8 }, (_, i) => ({
        ...tasks[0], id: 'upcoming-' + i, title: 'Upcoming ' + i, status: 'Pending', isCompleted: false,
        dueDate: '2099-12-20', completedAt: undefined,
      })), { ...tasks[0], id: 'Timing approved', title: 'Timing approved', clientApprovalStatus: 'Approved',
        approvalHistory: [{ id: 'approval', userId: client.id, status: 'Approved', createdAt: approval.toISOString() }] }],
      backend: { ...state.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
    });
  });
  await page.goto('/');
  await expect(page.getByText('Deliveries to review: 5', { exact: true })).toBeVisible();
  const upcoming = page.getByRole('region', {name:'Coming up'});
  await expect(upcoming.locator('article')).toHaveCount(6);
  await upcoming.getByRole('button',{name:'Show all 8'}).click();
  await expect(upcoming.locator('article')).toHaveCount(8);
  await upcoming.getByRole('link',{name:'Upcoming 7'}).click();
  await expect(page).toHaveURL(/taskId=upcoming-7/);
  await page.goBack();
  await expect(upcoming.locator('article')).toHaveCount(8);
  const waiting = page.getByRole('region', { name: 'Also waiting on you' });
  // The first review is the page's main card, so the list holds the other five.
  await expect(waiting.locator('article')).toHaveCount(5);
  await waiting.locator('article').filter({ hasText: 'Review queue 5' }).getByRole('button', { name: 'Review deliverable' }).click();
  const review = page.getByRole('dialog', { name: 'Delivery details' });
  await expect(review.getByRole('button', { name: 'Approve delivery' })).toBeVisible();
  await expect(review.getByRole('button', { name: 'Request changes' })).toBeVisible();
  await review.getByRole('button', { name: 'Close panel' }).click();
  await page.getByRole('link', { name: 'View all 6 review requests' }).click();
  await expect(page.locator('main article')).toHaveCount(6);
});

test('A client opens the report of a closed month, and only that month', async ({ page }) => {
  await page.goto('/login');
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    const client = state.users.find(user => user.role === 'Client')!;
    const clientName = client.companyName!;
    const clientId = state.clients.find(item => item.clientName === clientName)!.id;
    const start = (back: number) => { const now = new Date(); const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)); return day.toISOString().slice(0, 10); };
    const cycle = (id: string, back: number, status: string) => ({ ...state.serviceCycles[0], id, clientId, clientName, planId: 'report-plan', periodStart: start(back), periodEnd: `${start(back).slice(0, 8)}28`, status }) as (typeof state.serviceCycles)[number];
    const task = (id: string, extra = {}) => ({ ...state.tasks[0], id, title: id, clientName, clientId, visibility: 'client-visible' as const,
      status: 'Completed', isCompleted: true, dueDate: `${start(2).slice(0, 8)}10`, completedAt: `${start(2).slice(0, 8)}12T04:00:00.000Z`, clientApprovalStatus: 'Approved' as const, comments: [], approvalHistory: [], ...extra });
    const deliverable = (id: string, status: string, deliveredAt?: string) => ({ id, clientId, clientName, planId: 'report-plan', cycleId: 'report-closed', serviceItemId: 's', sequence: 1, title: id, status, deliveredAt, taskIds: [], attachments: [], createdAt: start(2), updatedAt: start(2) }) as (typeof state.deliverables)[number];
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${client.id}`, 'acknowledged');
    useStore.setState({ currentUser: { ...client, mustResetPassword: false },
      serviceCycles: [cycle('report-closed', 2, 'Completed'), cycle('report-open', 1, 'Published')],
      deliverables: [deliverable('Launch posters', 'Delivered', `${start(2).slice(0, 8)}12T04:00:00.000Z`), deliverable('Launch reel', 'In Progress')],
      tasks: [task('Handed in on time', { finishedOnTime: true }), task('Handed in late', { finishedOnTime: false }), task('Internal cost check', { visibility: 'internal' }), task('Foreign work', { clientName: 'Foreign company', clientId: 'foreign' })],
      users: state.users.map(user => user.role === 'Client' ? user : { ...user, name: 'PRIVATE STAFF IDENTITY' }),
      backend: { ...state.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
    });
  });
  await page.goto('/reports');
  const month = page.getByRole('combobox', { name: 'Month' });
  await expect(month.locator('option')).toHaveCount(1);
  const figures = page.locator('dl[aria-label="Monthly report"]');
  await expect(figures.getByText('Delivered', { exact: true }).locator('..')).toContainText('1 / 2');
  // How much was on time is for the team only.
  await expect(page.getByText(/on time:|^on time$/i)).toHaveCount(0);
  await expect(page.getByText('Launch posters')).toBeVisible();
  for (const hidden of ['Internal cost check', 'Foreign work', 'PRIVATE STAFF IDENTITY', 'Back to company']) await expect(page.getByText(hidden)).toHaveCount(0);
  // An open month cannot be reached by typing its address.
  const closed = await month.inputValue();
  await page.goto(`/reports?month=${new Date().toISOString().slice(0, 7)}`);
  await expect(month).toHaveValue(closed);
  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations.map(item => item.id)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({ serviceCycles: useStore.getState().serviceCycles.filter(item => item.status !== 'Completed') });
  });
  await expect(page.getByText('Your first report appears here after your first month is finished and closed.')).toBeVisible();

  // The team sees it on screen, but the copy they print for the client leaves it out.
  const clientId = await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    const boss = state.users.find(user => user.id === 'u-boss')!;
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${boss.id}`, 'acknowledged');
    const clientName = state.currentUser!.companyName;
    useStore.setState({ currentUser: { ...boss, mustResetPassword: false } });
    return state.clients.find(item => item.clientName === clientName)!.id;
  });
  await page.goto(`/clients/${encodeURIComponent(clientId)}/report?month=${closed}`);
  const teamOnly = page.getByText('On time: 1 of 2. Only your team sees this, and it is not printed.');
  await expect(teamOnly).toBeVisible();
  await expect(figures.getByText('On time', { exact: true })).toHaveCount(0);
  await page.emulateMedia({ media: 'print' });
  await expect(figures).toBeVisible();
  await expect(teamOnly).toBeHidden();
});
