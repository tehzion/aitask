import { expect, test, type Page } from '@playwright/test';

const signIn = async (page: Page, name: string) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).waitFor();
  await page.evaluate(async who => {
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const { RELEASE_NOTICE_ID } = await import('/src/lib/releaseNotice.ts');
    const state = useStore.getState();
    const user = state.users.find(item => item.name === who)!;
    enablePasswordResetBypass(user.id);
    localStorage.setItem(`aitask:release-notice:${RELEASE_NOTICE_ID}:${user.id}`, 'acknowledged');
    localStorage.setItem('aitask:onboarding:v1', JSON.stringify({ [user.id]: { status: 'skipped', updatedAt: new Date().toISOString() } }));
    localStorage.setItem('aitask:locale', 'en');
    useStore.setState({ currentUser: { ...user, mustResetPassword: false }, backend: { ...state.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 } });
  }, name);
};

test('a sent back notice shows the reason to the person who has to fix it', async ({ page }) => {
  await signIn(page, 'Boss Koo');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const { RELEASE_NOTICE_ID } = await import('/src/lib/releaseNotice.ts');
    const state = useStore.getState();
    const staff = state.users.find(item => item.name === 'Staff Demo')!;
    const base = state.tasks.find(item => !item.isCompleted)!;
    useStore.setState({ notifications: [], tasks: [...state.tasks, { ...base, id: 'reason-task', title: 'Menu poster', status: 'Waiting Approval', assignedTo: staff.id, comments: [], revisionCount: 0, workflowStepId: undefined, deliverableId: undefined }] });
    const result = useStore.getState().requestRevision('reason-task', 'The price is wrong');
    if (!result.ok) throw new Error(result.error);
    enablePasswordResetBypass(staff.id);
    localStorage.setItem(`aitask:release-notice:${RELEASE_NOTICE_ID}:${staff.id}`, 'acknowledged');
    localStorage.setItem('aitask:onboarding:v1', JSON.stringify({ [staff.id]: { status: 'skipped', updatedAt: new Date().toISOString() } }));
    useStore.setState({ currentUser: { ...staff, mustResetPassword: false } });
  });
  await page.goto('/notifications');
  await expect(page.locator('#main-content').getByText('requested a revision on "Menu poster". Reason: The price is wrong')).toBeVisible();
});

test('the new task form keeps the less-used choices closed but says what they are', async ({ page }) => {
  await signIn(page, 'Boss Koo');
  await page.goto('/tasks');
  await page.getByRole('button', { name: 'New task', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Create task', exact: true });
  const details = dialog.locator('summary');
  await expect(details).toContainText('Visible to client');
  const visibility = dialog.getByRole('combobox').filter({ has: page.locator('option[value="internal"]') });
  await expect(visibility).toBeHidden();
  await details.click();
  await visibility.selectOption('internal');
  await expect(details).toContainText('Internal only');
});

test('on a phone the PM lists above the work are closed rows that a link can open', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, 'Boss Koo');
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    const base = state.deliverables[0];
    const cycle = state.serviceCycles.find(item => item.id === base.cycleId)!;
    useStore.setState({
      serviceCycles: state.serviceCycles.map(item => (item.id === cycle.id ? { ...item, status: 'Published' as const } : item)),
      deliverables: [{ ...base, status: 'Ready' as const, title: 'Phone poster', readyAt: new Date().toISOString(), deliveredAt: undefined }],
    });
  });
  await page.goto('/manage');
  const poster = page.getByText('Phone poster', { exact: true });
  await expect(page.locator('summary', { hasText: 'Ready to deliver' })).toBeVisible();
  await expect(poster).toBeHidden();
  await page.goto('/manage#ready-to-deliver');
  await expect(poster).toBeVisible();
});
