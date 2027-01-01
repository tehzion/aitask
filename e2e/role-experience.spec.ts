import { expect, test, type Page } from '@playwright/test';

/** Opens the local demo as one person, past the first-visit messages. */
const openAs = async (page: Page, name: string, size: 'phone' | 'desktop' = 'phone', locale: 'en' | 'zh' = 'en') => {
  await page.setViewportSize(size === 'phone' ? { width: 390, height: 844 } : { width: 1280, height: 800 });
  await page.goto('/login');
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  await page.evaluate(async ([who, language]) => {
    localStorage.setItem('aitask:locale', language);
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const { RELEASE_NOTICE_ID } = await import('/src/lib/releaseNotice.ts');
    const user = useStore.getState().users.find(item => item.name === who)!;
    enablePasswordResetBypass(user.id);
    localStorage.setItem(`aitask:release-notice:${RELEASE_NOTICE_ID}:${user.id}`, 'acknowledged');
    useStore.setState({ currentUser: { ...user, mustResetPassword: false } });
  }, [name, locale]);
};

/** Copies one open task many times, so lists are as long as they are in a busy agency. */
const addTasks = (page: Page, count: number, change: Record<string, unknown>) => page.evaluate(async ([total, patch]) => {
  const { useStore } = await import('/src/store/index.ts');
  const { tasks } = useStore.getState();
  const base = tasks.find(task => !task.isCompleted)!;
  useStore.setState({ tasks: [...tasks, ...Array.from({ length: total as number }, (_, index) => ({
    ...base, id: `rx-${index}`, title: `Role check ${index + 1}`, workflowStepId: undefined, dependsOnTaskIds: [], ...(patch as object),
  }))] });
}, [count, change] as const);

test('the full task window scrolls on a phone and shows that a link was saved', async ({ page }) => {
  await openAs(page, 'Staff Demo');
  await addTasks(page, 1, { assignedTo: 'u-staff-demo-local', status: 'In Progress' });
  await page.goto('/tasks?taskId=rx-0');
  await page.getByRole('button', { name: 'Edit task' }).click();
  const close = page.getByRole('button', { name: 'Close Role check 1' });
  await expect(close).toBeInViewport();
  const link = page.getByLabel('Attachment URL');
  await link.scrollIntoViewIfNeeded();
  await expect(link).toBeInViewport();
  await link.fill('https://drive.google.com/file/d/example');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Output link updated.')).toBeInViewport();
  await expect(close).toBeInViewport();
});

test('a link to a Manage work list lands on that list every time', async ({ page }) => {
  await openAs(page, 'Boss Koo');
  await addTasks(page, 12, { status: 'Waiting Approval', dueDate: '' });
  await page.goto('/');
  const stages = page.getByRole('tablist', { name: 'Work by stage' });
  for (let visit = 0; visit < 2; visit += 1) {
    await page.getByRole('link', { name: /Tasks for you to review or close/ }).click();
    await expect(stages).toBeInViewport();
    await expect.poll(async () => (await stages.boundingBox())!.y).toBeLessThan(200);
    await page.goBack();
  }
  await page.goto('/manage');
  await page.getByRole('link', { name: /without a due date/ }).click();
  await expect.poll(async () => (await stages.boundingBox())!.y).toBeLessThan(200);
  // Choosing another tab leaves the page where it is.
  const before = await page.locator('#main-content').evaluate(main => main.scrollTop);
  await stages.getByRole('tab', { name: /^Active/ }).click();
  expect(await page.locator('#main-content').evaluate(main => main.scrollTop)).toBe(before);
});

for (const locale of ['en', 'zh'] as const) {
  test(`the task and workload tables show every column on a laptop (${locale})`, async ({ page }) => {
    await openAs(page, 'Boss Koo', 'desktop', locale);
    await addTasks(page, 3, { title: 'Chinese New Year family reunion dinner campaign key visual with bilingual captions and 3 size variations', status: 'Waiting Approval' });
    for (const path of ['/tasks', '/?tab=workload']) {
      await page.goto(path);
      const table = page.locator('#main-content table:visible').first();
      await expect(table).toBeVisible();
      expect(await table.evaluate(element => element.scrollWidth - element.parentElement!.clientWidth), path).toBeLessThanOrEqual(0);
    }
  });
}

test('sending work back asks what to fix, and cancelling a task asks first', async ({ page }) => {
  await openAs(page, 'Boss Koo');
  await addTasks(page, 1, { assignedTo: 'u-staff-demo-local', department: 'Designer', status: 'Waiting Approval', workState: { reviewRequestedAt: new Date().toISOString() } });
  await page.goto('/tasks?taskId=rx-0');
  const status = () => page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().tasks.find(task => task.id === 'rx-0')!.status);
  const panel = page.getByRole('dialog', { name: 'Role check 1' });
  await panel.getByRole('button', { name: 'Request revision' }).click();
  const note = panel.getByLabel('Revision note (optional)');
  await expect(note).toBeFocused();
  expect(await status()).toBe('Waiting Approval');
  await note.fill('The logo is too small.');
  await panel.getByRole('button', { name: 'Send back' }).click();
  await expect.poll(status).toBe('In Progress');
  // Whoever opens the work next sees what to fix without scrolling.
  await expect(panel.getByRole('button', { name: 'Request revision' })).toHaveCount(0);

  // The list of statuses shows for a status with no usual next step.
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({ tasks: useStore.getState().tasks.map(task => task.id === 'rx-0' ? { ...task, status: 'QA review' } : task) });
  });
  await panel.getByRole('button', { name: 'Cancel task' }).click();
  const question = page.getByRole('dialog', { name: 'Cancel this task?' });
  await question.getByRole('button', { name: 'Keep task' }).click();
  expect(await status()).toBe('QA review');
  await panel.getByRole('button', { name: 'Cancel task' }).click();
  await question.getByRole('button', { name: 'Cancel task' }).click();
  await expect.poll(status).toBe('Cancelled');
});

test('an HOD hands work to Staff from the home page, and reviews come before Staff members\' own tasks', async ({ page }) => {
  await openAs(page, 'HOD Demo');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { tasks, projects } = useStore.getState();
    const base = { ...tasks.find(task => !task.isCompleted && task.projectId)!, workflowStepId: undefined, dependsOnTaskIds: [], department: 'Designer' as const, secondaryAssigneeId: undefined, createdBy: 'u-admin', approvalMode: 'hod' as const, workflowStepKind: undefined, predecessorTaskIds: undefined, generatedFromDeliverable: undefined, deliverableId: undefined, serviceCycleId: undefined, reviewAccess: undefined, isCompleted: false };
    useStore.setState({
      projects: projects.map(project => ({ ...project, hodMemberIds: ['u-hod-demo-local'] })),
      tasks: [
        { ...base, id: 'rx-late', title: 'Late Staff task', assignedTo: 'u-staff-demo-local', status: 'In Progress', dueDate: '2020-01-01' },
        { ...base, id: 'rx-review', title: 'Work to review', assignedTo: 'u-staff-demo-local', status: 'Waiting Approval', dueDate: '2099-01-01', workState: { reviewRequestedAt: new Date().toISOString() } },
        { ...base, id: 'rx-hand', title: 'Work to hand out', assignedTo: 'u-hod-demo-local', responsibleHodId: 'u-hod-demo-local', assignmentState: 'pending_hod', status: 'Pending', dueDate: '2099-02-01' },
      ],
    });
  });
  await page.goto('/');
  await expect(page.locator('#staff-focus-title')).toHaveText('Work to review');
  await expect(page.getByRole('button', { name: 'Review work' })).toBeVisible();
  // The chosen tab is fully on screen, not cut off at the edge.
  await expect(page.getByRole('tab', { name: 'Department work' })).toBeInViewport({ ratio: 0.95 });

  await page.getByRole('button', { name: /Work to hand out/ }).first().click();
  const panel = page.getByRole('dialog', { name: 'Work to hand out' });
  await expect(panel.getByLabel('Assign to…: Work to hand out')).toBeVisible();
  await panel.getByRole('button', { name: 'Close Work to hand out' }).click();
  await page.goto('/');
  await page.getByLabel('Assign to…: Work to hand out').first().selectOption('u-staff-demo-local');
  await expect(page.getByText('Tasks Awaiting Staff Assignment')).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().tasks.find(task => task.id === 'rx-hand')!.assignedTo)).toBe('u-staff-demo-local');
});

test('a saved change on a long company page is confirmed where the person is working', async ({ page }) => {
  await openAs(page, 'Boss Koo');
  await page.goto('/clients/demo-service-client-urban');
  const status = page.getByLabel(/^Deliverable status:/).last();
  await status.scrollIntoViewIfNeeded();
  const next = await status.evaluate((select: HTMLSelectElement) => [...select.options].find(option => !option.disabled && option.value !== select.value)?.value);
  await status.selectOption(next!);
  await expect(page.getByText('Changes saved.')).toBeInViewport();
  await expect.poll(async () => (await page.getByRole('tablist', { name: 'Client workspace' }).boundingBox())!.y).toBeLessThan(110);
});

test('Staff see what to fix first on work that was sent back', async ({ page }) => {
  await openAs(page, 'Staff Demo');
  await addTasks(page, 1, { assignedTo: 'u-staff-demo-local', department: 'Designer', status: 'In Progress', revisionCount: 1, dueDate: '2020-01-01', predecessorTaskIds: undefined, comments: [{ id: 'rx-note', userId: 'u-hod-demo-local', text: 'Revision requested: The logo is too small.', createdAt: new Date().toISOString(), visibility: 'internal' }] });
  await page.goto('/tasks?taskId=rx-0');
  const panel = page.getByRole('dialog', { name: 'Role check 1' });
  await expect(panel.getByRole('region', { name: 'What to fix' })).toContainText('The logo is too small.');
  await expect(panel.getByRole('region', { name: 'What to fix' })).toBeInViewport({ ratio: 1 });
});

test('a client sees work waiting for them on the services page, and Approve steps back while they ask for a change', async ({ page }) => {
  await openAs(page, 'UrbanEats Client Demo');
  // Not part of the monthly plan: it still needs the client's answer.
  await addTasks(page, 1, { clientName: 'UrbanEats', status: 'Approved', clientApprovalStatus: 'Pending', visibility: 'client-visible', serviceCycleId: undefined, deliverableId: undefined, workflowStepKind: undefined, workflowTemplateId: undefined, predecessorTaskIds: undefined, dueDate: '2020-01-01' });
  await page.goto('/clients/demo-service-client-urban');
  await expect(page.getByText('This month’s scope and prices are saved')).toHaveCount(0);
  await page.getByRole('link', { name: 'Review deliverable' }).click();
  const panel = page.getByRole('dialog', { name: 'Delivery details' });
  await expect(panel.getByRole('heading', { name: 'Role check 1' })).toBeVisible();
  const approve = panel.getByRole('button', { name: 'Approve delivery' });
  const ask = panel.getByRole('button', { name: 'Request changes' });
  const colour = (button: typeof ask) => button.evaluate(element => getComputedStyle(element).backgroundColor);
  const main = await colour(approve);
  await panel.getByRole('button', { name: 'Colours' }).click();
  await expect.poll(() => colour(ask)).toBe(main);
  await expect.poll(() => colour(approve)).not.toBe(main);
  await panel.getByLabel('Decision note').fill('Colours: make the red darker');
  await ask.click();
  await expect(page.getByText('Your changes were sent to the team.')).toBeVisible();
  await expect(panel.getByText('The team is working on your changes.', { exact: true })).toBeVisible();
});

test('the client menu shows Deliveries as current on both addresses of that page', async ({ page }) => {
  await openAs(page, 'UrbanEats Client Demo');
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ['/tasks', '/clients']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { name: 'Deliveries', level: 1 })).toBeVisible();
      await expect(page.locator('a[href="/clients"][aria-current="page"]:visible').last()).toBeInViewport();
    }
  }
  await page.goto('/notifications');
  await expect(page.locator('a[href="/clients"][aria-current="page"]:visible')).toHaveCount(0);
});

test('task titles under the chosen calendar day are tall enough to tap on a phone', async ({ page }) => {
  await openAs(page, 'Project Manager Demo');
  await page.setViewportSize({ width: 390, height: 844 });
  const today = await page.evaluate(async () => (await import('/src/lib/utils.ts')).getTodayInputDate(new Date()));
  await addTasks(page, 1, { startDate: today, dueDate: today, status: 'In Progress' });
  await page.goto('/calendar');
  const title = page.locator('main a[href="/tasks?taskId=rx-0"]').first();
  await expect(title).toBeVisible();
  expect((await title.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

/** One deliverable of this month made in three shared steps, the way a plan makes them. */
const addSteppedDeliverable = (page: Page) => page.evaluate(async () => {
  const { useStore } = await import('/src/store/index.ts');
  const state = useStore.getState();
  const cycle = state.serviceCycles.find(item => item.clientName === 'UrbanEats' && item.status === 'Published')!;
  const base = state.tasks.find(task => !task.isCompleted)!;
  const day = (offset: number) => { const date = new Date(); date.setDate(date.getDate() + offset); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
  const step = (id: string, title: string, order: number, patch: object) => ({
    ...base, id, title, description: `What to check in part ${order}`, clientId: cycle.clientId, clientName: 'UrbanEats', projectId: undefined, projectName: undefined, serviceType: 'Video Shooting', visibility: 'client-visible' as const,
    deliverableId: 'rx-item', serviceCycleId: cycle.id, workflowStepId: undefined, workflowStepOrder: order, workflowStepKind: undefined, workflowTemplateId: undefined, dependsOnTaskIds: [], predecessorTaskIds: undefined,
    status: 'Pending' as const, isCompleted: false, clientApprovalStatus: 'Pending' as const, completedAt: undefined, comments: [], approvalHistory: [], startDate: day(0), dueDate: day(order), ...patch,
  });
  const now = new Date().toISOString();
  useStore.setState({
    tasks: [...state.tasks, step('rx-script', 'RX script check', 1, { status: 'Approved' }), step('rx-edit', 'RX edit video', 2, { status: 'In Progress' }), step('rx-post', 'RX posting', 3, {})],
    deliverables: [...state.deliverables, { id: 'rx-item', clientId: cycle.clientId, clientName: 'UrbanEats', planId: cycle.planId, cycleId: cycle.id, serviceItemId: cycle.serviceItems[0]?.id || '', sequence: 99, title: 'RX launch reel', status: 'In Progress' as const, taskIds: ['rx-script', 'rx-edit', 'rx-post'], attachments: [], createdAt: now, updatedAt: now }],
    notifications: [{ id: 'rx-notice', targetClient: 'UrbanEats', title: 'Task Ready for Approval', message: '"RX script check" is ready for client review.', route: { page: 'tasks' as const, entityId: 'rx-script' }, isRead: false, createdAt: now, iconType: 'success' as const }, ...state.notifications],
  });
});

test('a client sees a deliverable once, by its own name, and can still answer the request behind it', async ({ page }) => {
  await openAs(page, 'UrbanEats Client Demo', 'desktop');
  await addSteppedDeliverable(page);
  const main = page.locator('#main-content');
  for (const path of ['/', '/tasks', '/calendar', '/clients/demo-service-client-urban?tab=deliveries', '/notifications']) {
    await page.goto(path);
    await expect(main.getByText('RX launch reel').first(), path).toBeVisible();
    await expect(main.getByText(/RX (script check|edit video|posting)/), path).toHaveCount(0);
  }
  await page.goto('/tasks');
  await expect(main.getByRole('link', { name: 'RX launch reel', exact: true })).toHaveCount(1);

  // An old link to another step opens the item, on the part that needs an answer.
  await page.goto('/tasks?taskId=rx-post');
  const panel = page.getByRole('dialog', { name: 'Delivery details' });
  await expect(panel.getByRole('heading', { name: 'RX launch reel' })).toBeVisible();
  await expect(panel.getByText('What to check in part 1')).toBeVisible();
  await panel.getByRole('button', { name: 'Approve delivery' }).click();
  await expect(page.getByText('Thank you. The delivery is approved.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Approve delivery' })).toHaveCount(0);
  await expect(panel.getByText('In delivery', { exact: true })).toBeVisible();
  const decisions = await page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().tasks.filter(task => task.deliverableId === 'rx-item').map(task => task.clientApprovalStatus));
  expect(decisions).toEqual(['Approved', 'Pending', 'Pending']);
});

test('a client\'s answer that is not saved stays on the same request until it is', async ({ page }) => {
  await openAs(page, 'UrbanEats Client Demo');
  await addSteppedDeliverable(page);
  await page.goto('/tasks?taskId=rx-script');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({
      commitPendingMutation: async () => {
        useStore.setState(state => ({ backend: { ...state.backend, mode: 'supabase', status: 'retry_required', hasLocalChanges: true, pendingMutations: 1, errorCode: 'RETRY_REQUIRED', error: 'Save confirmation timed out.' } }));
        return { ok: false, code: 'RETRY_REQUIRED', error: 'Save confirmation timed out.' };
      },
      retryPendingSave: async () => {
        useStore.setState(state => ({ backend: { ...state.backend, status: 'live', hasLocalChanges: false, pendingMutations: 0, errorCode: undefined, error: undefined } }));
        return { ok: true };
      },
    });
  });
  const panel = page.getByRole('dialog', { name: 'Delivery details' });
  await panel.getByRole('button', { name: 'Approve delivery' }).click();
  await expect(panel.getByRole('alert').first()).toContainText('Save not confirmed.');
  await expect(panel.getByText('Needs your review', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Retry my changes' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByText('In delivery', { exact: true })).toBeVisible();
  const answers = await page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().tasks.find(task => task.id === 'rx-script')!.approvalHistory!.length);
  expect(answers).toBe(1);
});

const startState = (page: Page) => page.evaluate(async () => {
  const task = (await import('/src/store/index.ts')).useStore.getState().tasks.find(item => item.id === 'rx-0')!;
  return { status: task.status, acceptedBy: task.workState?.acceptedBy, lines: (task.workHistory || []).map(event => event.fields) };
});

test('Start work also accepts the task; a refused save undoes both and a retry records them once', async ({ page }) => {
  await openAs(page, 'Staff Demo');
  await addTasks(page, 1, { assignedTo: 'u-staff-demo-local', status: 'Pending', workState: undefined, workHistory: [], predecessorTaskIds: undefined });
  await page.goto('/tasks?taskId=rx-0');
  const panel = page.getByRole('dialog', { name: 'Role check 1' });
  await expect(panel.getByText('Starting work also accepts the task.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Accept assignment' })).toBeVisible();
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const saved = structuredClone(useStore.getState().tasks);
    useStore.setState({
      commitPendingMutation: async () => {
        useStore.setState(state => ({ backend: { ...state.backend, mode: 'supabase', status: 'retry_required', errorCode: 'FORBIDDEN', error: 'You do not have permission to make this change.', hasLocalChanges: true, pendingMutations: 1 } }));
        return { ok: false, code: 'FORBIDDEN', error: 'You do not have permission to make this change.' };
      },
      discardMutation: async () => { useStore.setState(state => ({ tasks: saved, backend: { ...state.backend, mode: 'supabase', status: 'live', hasLocalChanges: false, pendingMutations: 0, pendingCommandType: undefined, errorCode: undefined, error: undefined } })); },
    });
  });
  const start = panel.getByRole('button', { name: 'Start work', exact: true });
  await start.click();
  await expect(panel.getByRole('alert')).toContainText('You do not have permission');
  await expect.poll(() => startState(page)).toEqual({ status: 'Pending', acceptedBy: undefined, lines: [] });

  // The next try does not reach the server the first time, then does.
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({
      commitPendingMutation: async () => {
        useStore.setState(state => ({ backend: { ...state.backend, mode: 'supabase', status: 'retry_required', hasLocalChanges: true, pendingMutations: 1, errorCode: 'RETRY_REQUIRED', error: 'Save confirmation timed out.' } }));
        return { ok: false, code: 'RETRY_REQUIRED', error: 'Save confirmation timed out.' };
      },
      retryPendingSave: async () => {
        useStore.setState(state => ({ backend: { ...state.backend, status: 'live', hasLocalChanges: false, pendingMutations: 0, errorCode: undefined, error: undefined } }));
        return { ok: true };
      },
    });
  });
  await start.click();
  await panel.getByRole('button', { name: 'Retry my changes', exact: true }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  expect(await startState(page)).toEqual({ status: 'In Progress', acceptedBy: 'u-staff-demo-local', lines: [['status', 'acceptedBy']] });
  await expect(panel.getByRole('button', { name: 'Accept assignment' })).toHaveCount(0);
  await expect(panel.getByText('Started work and accepted the task').first()).toBeAttached();
});

test('nobody with late work is shown as available', async ({ page }) => {
  await openAs(page, 'Boss Koo', 'desktop');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { tasks, users } = useStore.getState();
    const base = tasks.find(task => !task.isCompleted)!;
    const people = Array.from({ length: 5 }, (_, index) => ({ ...users.find(user => user.role === 'Staff')!, id: `rx-p${index}`, name: `RX Person ${index}`, email: undefined, authUserId: undefined }));
    useStore.setState({
      users: [...users, ...people],
      tasks: people.flatMap((person, index) => Array.from({ length: index + 1 }, (_, count) => ({ ...base, id: `rx-l${index}-${count}`, title: `Late ${index}-${count}`, assignedTo: person.id, secondaryAssigneeId: undefined, status: 'In Progress' as const, dueDate: '2020-01-01' }))),
    });
  });
  await page.goto('/?tab=workload');
  const row = (name: string) => page.getByRole('row').filter({ hasText: name });
  await expect(row('RX Person 0').getByText('1 overdue', { exact: true })).toBeVisible();
  await expect(row('RX Person 1').getByText('2 overdue', { exact: true })).toBeVisible();
  await expect(row('RX Person 4').getByText('Attention', { exact: true })).toBeVisible();
  for (let index = 0; index < 5; index += 1) await expect(row(`RX Person ${index}`).getByText('Available')).toHaveCount(0);
});

for (const name of ['Boss Koo', 'HOD Demo', 'Staff Demo', 'Account Demo', 'UrbanEats Client Demo']) {
  test(name + ' keeps the standard Inbox without PM portfolio data', async ({ page }) => {
    await openAs(page, name);
    await page.goto('/notifications');
    await expect(page.getByRole('region', { name: 'Notification center' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Portfolio briefing' })).toHaveCount(0);
    await expect(page.getByLabel('Internal follow-up note')).toHaveCount(0);
  });
}
