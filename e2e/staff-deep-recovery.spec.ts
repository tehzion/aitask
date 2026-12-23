import { expect, test, type Page } from '@playwright/test';

const id = 'staff-deep-task';
const title = 'Staff deep recovery task';
// The seeded task starts today, so the new due date must always be later than today.
const newDue = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
// The calendar date tests run as the PM who created the task; Staff are covered separately.
const seed = async (page: Page, route = '/calendar', actor: 'staff' | 'pm' = 'staff') => {
  await page.goto('/login');
  // Let the app finish its startup load so seeded state is not overwritten.
  await page.waitForFunction(() => Boolean(document.querySelector('form input, main')));
  await page.evaluate(async as => {
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const state = useStore.getState();
    const staff = state.users.find(user => user.name === 'Staff Demo')!;
    const pm = state.users.find(user => user.role === 'Project Manager' && !user.isSuperAdmin)!;
    const actorUser = as === 'pm' ? pm : staff;
    enablePasswordResetBypass(actorUser.id);
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${actorUser.id}`, 'acknowledged');
    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    useStore.setState({ currentUser: { ...actorUser, mustResetPassword: false },
      backend: { ...state.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
      tasks: [{ ...state.tasks[0], id: 'staff-deep-task', title: 'Staff deep recovery task', clientName: 'Staff deep company',
        clientId: undefined, projectId: undefined, projectName: undefined, serviceCycleId: undefined, deliverableId: undefined,
        assignedTo: staff.id, createdBy: actorUser.id, assignedBy: actorUser.id, department: staff.department, predecessorTaskIds: [],
        startDate: date, dueDate: date, status: 'Pending', completionPercentage: 0, isCompleted: false,
        comments: [], attachmentLink: '', attachmentName: '', updatedAt: '2026-10-07T00:00:00.000Z' }],
      clients: [], projects: [], notifications: [], serviceCycles: [], deliverables: [], clientPlans: [] });
  }, actor);
  await page.goto(route);
};

const dates = async (page: Page) => {
  await seed(page, '/calendar', 'pm');
  await page.getByRole('button', { name: `Edit dates for ${title}`, exact: true }).click();
  return page.getByRole('dialog', { name: 'Edit task dates' });
};
const hold = async (page: Page) => page.evaluate(async () => {
  const { useStore } = await import('/src/store/index.ts');
  useStore.setState({ commitPendingMutation: () => new Promise(resolve => {
    (window as unknown as { finishDeepSave: (ok: boolean) => void }).finishDeepSave = ok => resolve({ ok, error: ok ? undefined : 'Date confirmation missing.' });
  }) });
});
const finish = (page: Page, ok = true) => page.evaluate(saved => (window as unknown as { finishDeepSave: (ok: boolean) => void }).finishDeepSave(saved), ok);

test('Staff can open the date editor for their task in the calendar', async ({ page }) => {
  await seed(page);
  await page.getByRole('button', { name: `Edit dates for ${title}`, exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Edit task dates' })).toBeVisible();
});

for (const mobile of [false, true]) {
 test(`${mobile ? 'mobile' : 'desktop'} date draft requires confirmation before Escape`, async ({ page }) => {
  await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  const dialog = await dates(page);
  await dialog.locator('input[type=date]').last().fill(newDue);
  expect(await page.evaluate(async () => (await import('/src/lib/unsavedChanges.ts')).hasUnsavedChanges())).toBe(true);
  let prompts = 0;
  page.on('dialog', async prompt => { prompts++; await prompt.dismiss(); });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  expect(prompts).toBe(1);
  await expect(dialog.locator('input[type=date]').last()).toHaveValue(newDue);
 });
}


test('Calendar locks submitted dates and task navigation during save', async ({ page }) => {
  const dialog = await dates(page);
  await hold(page);
  await dialog.locator('input[type=date]').last().fill(newDue);
  await dialog.getByRole('button', { name: 'Save dates', exact: true }).click();
  await expect(dialog.locator('input[type=date]').first()).toBeDisabled();
  await expect(dialog.locator('input[type=date]').last()).toBeDisabled();
  await expect(dialog.getByRole('link', { name: 'Open task' })).toHaveAttribute('aria-disabled', 'true');
  await finish(page);
  await expect(dialog).toBeHidden();
});

test('Calendar handles a rejected save promise without leaving controls stuck', async ({ page }) => {
  const dialog = await dates(page);
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({ commitPendingMutation: async () => { throw new Error('Calendar network interrupted.'); } });
  });
  await dialog.locator('input[type=date]').last().fill(newDue);
  await dialog.getByRole('button', { name: 'Save dates', exact: true }).click();
  await expect(dialog.getByRole('alert').first()).toContainText('Calendar network interrupted.');
  await expect(dialog.getByRole('button', { name: 'Retry dates', exact: true })).toBeEnabled();
  await expect(dialog.getByRole('button', { name: 'Close date editor' })).toBeEnabled();
});

for (const sessionChange of [false, true]) {
  test(`Calendar failure preserves ${sessionChange ? 'another session' : 'newer pulled'} dates`, async ({ page }) => {
    const dialog = await dates(page);
    await hold(page);
    await dialog.locator('input[type=date]').last().fill(newDue);
    await dialog.getByRole('button', { name: 'Save dates', exact: true }).click();
    await page.evaluate(async changeSession => {
      const { useStore } = await import('/src/store/index.ts');
      if (changeSession) (await import('/src/lib/workspaceSession.ts')).invalidateWorkspaceSession();
      useStore.setState(state => ({ tasks: state.tasks.map(task => ({ ...task, startDate: '2026-11-10', dueDate: '2026-11-15', updatedAt: '2026-11-10T12:00:00.000Z' })) }));
    }, sessionChange);
    await finish(page, false);
    await expect.poll(() => page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().tasks[0].dueDate)).toBe('2026-11-15');
  });
}

test('Staff Full edit preserves a newer details draft when earlier details save completes', async ({ page }) => {
  await seed(page, `/tasks?taskId=${id}`);
  await page.getByRole('button', { name: 'Edit task', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await hold(page);
  await page.getByLabel('Task Title', { exact: true }).fill('Submitted title');
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await page.getByLabel('Task Title', { exact: true }).fill('Later unsent title');
  await finish(page);
  await expect(page.getByLabel('Task Title', { exact: true })).toHaveValue('Later unsent title');
});

test('Date retry applies the retained attempt once and clears the editor', async ({ page }) => {
  const dialog = await dates(page);
  await page.evaluate(async saved => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({ commitPendingMutation: async () => ({ ok: false, error: 'Confirmation missing.' }),
      retryPendingSave: async () => {
        useStore.setState(state => ({ tasks: state.tasks.map(task => ({ ...task, dueDate: saved })) }));
        return { ok: true };
      } });
  }, newDue);
  await dialog.locator('input[type=date]').last().fill(newDue);
  await dialog.getByRole('button', { name: 'Save dates', exact: true }).click();
  await expect(dialog.getByText('Attempted range retained')).toBeVisible();
  await dialog.getByRole('button', { name: 'Retry dates', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(async () => (await import('/src/lib/unsavedChanges.ts')).hasUnsavedChanges())).toBe(false);
});

test('Date retry with no applied command never claims the dates were saved', async ({ page }) => {
  const dialog = await dates(page);
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({ commitPendingMutation: async () => ({ ok: false, error: 'Confirmation missing.' }), retryPendingSave: async () => ({ ok: true }) });
  });
  await dialog.locator('input[type=date]').last().fill(newDue);
  await dialog.getByRole('button', { name: 'Save dates', exact: true }).click();
  expect(await page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().tasks[0].dueDate)).not.toBe(newDue);
  await dialog.getByRole('button', { name: 'Retry dates', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('The pending date change was not applied.');
  await expect(dialog.locator('input[type=date]').last()).not.toHaveValue(newDue);
  await expect(page.getByText('Dates saved.', { exact: true })).toHaveCount(0);
});

test('Date recovery catches retry and reload exceptions and can use latest afterward', async ({ page }) => {
  const dialog = await dates(page);
  const original = await dialog.locator('input[type=date]').last().inputValue();
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState({ commitPendingMutation: async () => ({ ok: false, error: 'Confirmation missing.' }),
      retryPendingSave: async () => { throw new Error('Retry interrupted.'); },
      discardMutation: async () => { throw new Error('Reload interrupted.'); } });
  });
  await dialog.locator('input[type=date]').last().fill(newDue);
  await dialog.getByRole('button', { name: 'Save dates', exact: true }).click();
  await dialog.getByRole('button', { name: 'Retry dates', exact: true }).click();
  await expect(dialog.getByRole('alert').first()).toContainText('Retry interrupted.');
  await dialog.getByRole('button', { name: 'Restore saved dates', exact: true }).click();
  await expect(dialog.getByRole('alert').first()).toContainText('Reload interrupted.');
  await page.evaluate(async () => (await import('/src/store/index.ts')).useStore.setState({ discardMutation: async () => undefined }));
  await dialog.getByRole('button', { name: 'Restore saved dates', exact: true }).click();
  await expect(dialog.locator('input[type=date]').last()).toHaveValue(original);
  await expect(dialog.getByRole('button', { name: 'Save dates', exact: true })).toBeEnabled();
});

test('Staff Full edit catches save exceptions and retries the original details while keeping newer input', async ({ page }) => {
  await seed(page, `/tasks?taskId=${id}`);
  await page.getByRole('button', { name: 'Edit task', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const original = useStore.getState().updateTask;
    (window as unknown as { detailApplications: number }).detailApplications = 0;
    useStore.setState({ updateTask: (...args) => { (window as unknown as { detailApplications: number }).detailApplications++; return original(...args); },
      commitPendingMutation: async () => { throw new Error('Details network interrupted.'); }, retryPendingSave: async () => ({ ok: true }) });
  });
  await page.getByLabel('Task Title', { exact: true }).fill('Submitted title');
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Details network interrupted.');
  await page.getByLabel('Task Title', { exact: true }).fill('Later unsent title');
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect(page.getByLabel('Task Title', { exact: true })).toHaveValue('Later unsent title');
  await expect(page.getByText('Details network interrupted.', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { detailApplications: number }).detailApplications)).toBe(1);
  expect(await page.evaluate(async () => (await import('/src/store/index.ts')).useStore.getState().tasks[0].title)).toBe('Submitted title');
});

test('Staff cancelling Full edit asks before resetting the details draft', async ({ page }) => {
  await seed(page, `/tasks?taskId=${id}`);
  await page.getByRole('button', { name: 'Edit task', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Task Title', { exact: true }).fill('Unsaved title');
  page.once('dialog', prompt => prompt.dismiss());
  await page.getByRole('button', { name: 'Cancel Edit', exact: true }).click();
  await expect(page.getByLabel('Task Title', { exact: true })).toHaveValue('Unsaved title');
  page.once('dialog', prompt => prompt.accept());
  await page.getByRole('button', { name: 'Cancel Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Task Title', { exact: true })).toHaveValue(title);
});

test('Staff Full edit retry preserves a draft whose original command was discarded', async ({ page }) => {
  await seed(page, `/tasks?taskId=${id}`);
  await page.getByRole('button', { name: 'Edit task', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.evaluate(async () => (await import('/src/store/index.ts')).useStore.setState({
    commitPendingMutation: async () => ({ ok: false, error: 'Confirmation missing.' }), retryPendingSave: async () => ({ ok: true }),
  }));
  await page.getByLabel('Task Title', { exact: true }).fill('Submitted but discarded title');
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    useStore.setState(state => ({ tasks: state.tasks.map(task => ({ ...task, title: 'Staff deep recovery task' })) }));
  });
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('The pending task update is no longer available.');
  await expect(page.getByLabel('Task Title', { exact: true })).toHaveValue('Submitted but discarded title');
});

for (const locale of ['en', 'zh'] as const) {
  test(`Calendar ${locale} recovery describes saved dates and explains a permission rejection`, async ({ page }) => {
    await seed(page, '/calendar', 'pm');
    await page.evaluate(value => localStorage.setItem('aitask:locale', value), locale);
    await page.reload();
    await page.getByRole('button', { name: `${locale === 'zh' ? '编辑日期：' : 'Edit dates for'} ${title}`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: locale === 'zh' ? '编辑任务日期' : 'Edit task dates' });
    const original = await dialog.locator('input[type=date]').last().inputValue();
    await page.evaluate(async () => {
      const { useStore } = await import('/src/store/index.ts');
      useStore.setState({ commitPendingMutation: async () => ({ ok: false, code: 'FORBIDDEN', error: 'You do not have permission to make this change.' }), discardMutation: async () => undefined });
    });
    await dialog.locator('input[type=date]').last().fill(newDue);
    await dialog.getByRole('button', { name: locale === 'zh' ? '保存日期' : 'Save dates', exact: true }).click();
    await expect(dialog.getByRole('alert').first()).toContainText(locale === 'zh' ? '您没有进行此更改的权限。' : 'You do not have permission to make this change.');
    await expect(dialog.getByRole('alert').last()).toContainText(locale === 'zh' ? '请先让任务负责人检查您的权限' : 'Ask the task owner to check your access before retrying');
    await expect(dialog.getByRole('button', { name: '使用最新版本', exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: locale === 'zh' ? '恢复已保存日期' : 'Restore saved dates', exact: true }).click();
    await expect(dialog.locator('input[type=date]').last()).toHaveValue(original);
  });
}
