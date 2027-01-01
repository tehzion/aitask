import { expect, test, type Page } from '@playwright/test';

async function seedPortfolio(page: Page, boss = false) {
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00+08:00'));
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible({ timeout: 20_000 });
  await page.evaluate(async management => {
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const state = useStore.getState();
    const pm = state.users.find(user => user.role === 'Project Manager' && !user.isSuperAdmin)!;
    const staff = state.users.find(user => user.name === 'Staff Demo')!;
    const actor = management ? state.users.find(user => user.isSuperAdmin)! : pm;
    enablePasswordResetBypass(actor.id);
    localStorage.setItem(`aitask:release-notice:2026-11-start-wording:${actor.id}`, 'acknowledged');
    const client = { id: 'billing-co', clientName: 'PM Billing Co', createdBy: pm.id };
    const other = { id: 'billing-other', clientName: 'Foreign Billing Co', createdBy: 'other-pm' };
    const project = { id: 'influencer-project', clientId: client.id, clientName: client.clientName, projectName: 'Creator campaign', services: ['Design'], startDate: '2026-11-01', deadline: '', isInfluencerProject: true, createdBy: pm.id, projectManagerIds: [pm.id] };
    const regular = { ...project, id: 'regular-project', projectName: 'Regular campaign', isInfluencerProject: false };
    const foreign = { ...project, id: 'foreign-project', clientId: other.id, clientName: other.clientName, projectName: 'Foreign creator campaign', createdBy: 'other-pm', projectManagerIds: ['other-pm'] };
    const plan = { id: 'billing-plan', clientId: client.id, clientName: client.clientName, name: 'Creator package', status: 'Active', revision: 1, origin: 'custom', startDate: '2026-11-01', billingDay: 1, currency: 'MYR', discountType: 'none', discountValue: 0, taxRateBps: 0, serviceItems: [] };
    const cycle = { id: 'billing-dec', clientId: client.id, clientName: client.clientName, planId: plan.id, planRevision: 1, periodStart: '2026-12-01', periodEnd: '2026-12-31', status: 'Published', currency: 'MYR', discountType: 'none', discountValue: 0, taxRateBps: 0, serviceItems: [] };
    const old = { ...cycle, id: 'billing-nov', periodStart: '2026-11-01', periodEnd: '2026-11-30', status: 'Completed' };
    const receipt = { id: 'paid', cycleId: cycle.id, clientId: client.id, createdBy: pm.id, createdAt: '2026-12-13T10:00:00Z', paymentDate: '2026-12-13', amountMinor: 50000 };
    const projectTask = {
      id: 'influencer-job', title: 'Approve creator draft', clientId: client.id, clientName: client.clientName,
      projectId: project.id, projectName: project.projectName, assignedTo: pm.id, secondaryAssigneeId: staff.id,
      createdBy: pm.id, department: 'Designer', serviceType: 'Design', description: '', priority: 'Medium',
      status: 'In Progress', isCompleted: false, clientApprovalStatus: 'Pending', completionPercentage: 20,
      revisionCount: 0, isRecurring: false, visibility: 'internal', startDate: '2026-12-04', dueDate: '2026-12-09',
    };
    for (const member of [actor,staff]) {
      const reviews = [cycle,old,{...cycle,id:'foreign-dec',clientId:other.id}].map((c,i)=>({
        id:c.id,client_id:c.clientId,cycle_id:c.id,actor_id:pm.id,created_at:c.periodStart,revision:1,
        invoice_no:c.id,issued_on:c.periodStart,due_on:c.periodStart,decision:'verified',
        gross_minor:[200000,120000,300000][i],credit_minor:0,receipts:i===0?{paid:false,voided:true}:{},
      }));
      localStorage.setItem(JSON.stringify(['aitask_invoice_reviews',false,member.id]),JSON.stringify(reviews));
    }
    useStore.setState({
      currentUser: { ...actor, mustResetPassword: false }, clients: [client, other],
      projects: [project, regular, foreign], clientPlans: [plan],
      serviceCycles: [cycle, old, { ...cycle, id: 'foreign-dec', clientId: other.id, clientName: other.clientName }],
      servicePricingSnapshots: [
        { id: 'second-price', parentType: 'service_cycle', parentId: 'foreign-dec', clientId: other.id, totalMinor: 300000, itemPrices: [] },
        { id: 'dec-price', parentType: 'service_cycle', parentId: cycle.id, clientId: client.id, totalMinor: 200000, itemPrices: [] },
        { id: 'nov-price', parentType: 'service_cycle', parentId: old.id, clientId: client.id, totalMinor: 120000, itemPrices: [] },
      ],
      serviceCyclePayments: [receipt, { ...receipt, id: 'voided', amountMinor: 25000, voidedAt: '2026-12-14T10:00:00Z', voidedBy: pm.id }],
      tasks: [projectTask, { ...projectTask, id: 'regular-task', projectId: regular.id, title: 'Regular project task' }, { ...projectTask, id: 'foreign-task', projectId: foreign.id, clientId: other.id, clientName: other.clientName, createdBy: foreign.createdBy, assignedTo: foreign.createdBy, title: 'Foreign project task' }],
      deliverables: [], cycleComments: [],
      backend: { ...state.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
    });
  }, boss);
}

test('PM reports reconcile billed months and receipts within the portfolio on desktop and mobile', async ({ page }) => {
  test.setTimeout(75_000);
  await seedPortfolio(page);
  await page.goto('/manage');
  const summary = page.getByRole('region', { name: 'Portfolio briefing' });
  await expect(page.getByRole('region', { name: 'Financial overview' })).toHaveCount(0);
  await expect(summary.getByRole('link', { name: /^Outstanding/ })).toContainText('1,500.00');
  await expect(summary.getByRole('link', { name: /^Earlier balances/ })).toContainText('1,200.00');
  await expect(summary.getByRole('link', { name: /^Influencer tasks/ })).toContainText('Influencer tasks · 1');
  await summary.getByText('Needs follow-up', { exact: false }).click();
  await expect(summary).not.toContainText('Foreign');
  await summary.getByRole('link', { name: /Payment voided.*1,500/ }).click();
  const follow = page.getByRole('region', { name: 'Outstanding in selected month' });
  await follow.getByLabel('Internal follow-up note').fill('Client requested Friday');
  await follow.getByLabel('Next reminder').fill('2026-12-18');
  await follow.getByRole('button', { name: 'Mark followed up' }).click();
  await expect(follow).toContainText('Follow-up saved');
  await page.goto('/notifications');
  await summary.getByLabel('Update category').selectOption('Payments');
  await summary.getByText('Needs follow-up', { exact: false }).click();
  await expect(summary.getByRole('link', { name: /Urgent follow-up/ })).toHaveCount(1);
  await summary.getByText('Recent updates', { exact: false }).click();
  await summary.getByRole('link', { name: /Client requested Friday/ }).click();
  await page.getByText(/Payment activity \(/).click();
  await expect(page.getByText(/Client requested Friday/)).toBeVisible();

  await page.goto('/reports?view=billing');
  const report = page.getByRole('region', { name: 'Billing & payments', exact: true });
  await expect(report.getByRole('heading', { name: 'Monthly invoice summary' })).toBeVisible({ timeout: 20_000 });
  const invoiceList = report.getByRole('region', { name: 'Monthly invoice list', exact: true });
  await expect(invoiceList).toContainText('Creator package');
  await expect(invoiceList).toContainText('2,000.00');
  await expect(invoiceList).toContainText('500.00');
  await expect(invoiceList).toContainText('1,500.00');
  await expect(invoiceList).toContainText('Partly paid');
  await expect(report.getByRole('option', { name: 'Foreign Billing Co' })).toHaveCount(0);
  await expect(invoiceList).not.toContainText('1,200.00');
  await report.getByLabel('Billing month', { exact: true }).fill('2026-11');
  await expect(invoiceList).toContainText('1,200.00');
  await expect(invoiceList).not.toContainText('2,000.00');
  await report.getByLabel('Billing month', { exact: true }).fill('2026-12');
  await report.getByText('By company and package', { exact: true }).click();
  await report.getByRole('button', { name: 'PM Billing Co · Creator package' }).click();
  await expect(invoiceList.getByRole('combobox', { name: 'Package' })).toHaveValue('package:Creator package');
  await report.getByRole('button', { name: /^Received/ }).click();
  await expect(invoiceList.getByRole('combobox', { name: 'Payment status' })).toHaveValue('received');
  await report.getByRole('tab', { name: 'Payment reminders' }).click();
  await expect(report.getByRole('region', { name: 'Outstanding from earlier months' })).toContainText('1,200.00');
  await expect(report.getByRole('region', { name: 'Outstanding in selected month' })).toContainText('1,500.00');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await report.getByRole('region', { name: 'Outstanding in selected month' }).getByRole('link', { name: 'Payment records' }).click();
  const history = page.getByRole('region', { name: 'Payment records', exact: true });
  await expect(history).toContainText('500.00');
  await expect(history).toContainText('250.00');
  await expect(history).toContainText('Voided');
  await expect(history.getByRole('combobox', { name: 'Service month' })).toHaveValue('billing-dec');

  await history.getByRole('link', { name: 'Manage month payments' }).click();
  const paymentRow = page.locator('#payment-billing-dec');
  await paymentRow.getByRole('button', { name: 'Full payment', exact: true }).click();
  const paymentDialog = page.getByRole('dialog', { name: 'Payment records' });
  await expect(paymentDialog.getByLabel('Amount (MYR)')).toHaveValue('1500.00');
  await paymentDialog.getByRole('button', { name: 'Record payment', exact: true }).click();
  await expect(paymentDialog.getByRole('listitem').filter({ hasText: '1,500.00' })).toBeVisible();
  await paymentDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('link', { name: 'Back to billing report' }).click();
  await expect(report.getByLabel('Billing month', { exact: true })).toHaveValue('2026-12');
  await expect(report.getByRole('combobox', { name: 'Company', exact: true })).toHaveValue('billing-co');
  await expect(report.getByRole('region', { name: 'Outstanding in selected month' })).toContainText('No outstanding balance in this month.');

  await report.getByRole('tab', { name: 'Monthly invoices' }).click();
  await expect(invoiceList).toContainText('Unverified');
  await invoiceList.getByRole('link', { name: 'Payment records' }).click();
  await history.getByRole('link', { name: 'Manage month payments' }).click();
  await paymentRow.getByRole('button', { name: 'Payment records', exact: true }).click();
  await paymentDialog.getByRole('listitem').filter({ hasText: '1,500.00' }).getByRole('button', { name: 'Void receipt' }).click();
  await page.clock.setFixedTime(new Date('2026-12-15T12:05:00+08:00'));
  await paymentDialog.getByLabel('Reason for voiding').fill('Receipt correction');
  await paymentDialog.locator('form').getByRole('button', { name: 'Void receipt' }).click();
  await expect(paymentDialog.getByRole('listitem').filter({ hasText: '1,500.00' })).toContainText('Voided');
  await paymentDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('link', { name: 'Back to billing report' }).click();
  await expect(invoiceList).toContainText('Unverified');
  await expect(invoiceList).toContainText('1,500.00');
  await invoiceList.locator('summary').first().click();
  await expect(invoiceList.getByLabel('Verification status')).toHaveCount(0);
  await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    const user=useStore.getState().currentUser!;
    useStore.setState({currentUser:{...user,permissions:{...user.permissions,verifyPayments:true}}});
  });
  await invoiceList.getByLabel('Verification status').selectOption('verified');
  await invoiceList.getByRole('button',{name:'Save review'}).click();
  await expect(invoiceList).toContainText('Partly paid');
  await report.getByRole('tab', { name: 'Payment reminders' }).click();
  await page.reload();
  await expect(report.getByRole('region', { name: 'Outstanding in selected month' })).toContainText('1,500.00');
  await expect(report.getByRole('region', { name: 'Outstanding from earlier months' })).toContainText('1,200.00');

  await page.goto('/manage');
  await summary.getByText('Needs follow-up', { exact: false }).click();
  await expect(summary.getByRole('link', { name: /Payment voided.*1,500/ })).toBeVisible();

  await page.goto('/reports?view=monthly');
  const influencer = page.getByRole('region', { name: 'Influencer project task record' });
  await expect(influencer.getByRole('link', { name: 'Approve creator draft' })).toBeVisible();
  await influencer.getByRole('combobox', { name: 'Assignee' }).selectOption({ label: 'Staff Demo' });
  await expect(influencer.getByRole('link', { name: 'Approve creator draft' })).toHaveAttribute('href', '/tasks?taskId=influencer-job');
  await expect(influencer).not.toContainText('Regular project task');
  await expect(influencer).not.toContainText('Foreign project task');
  const operations = page.getByRole('region', { name: 'Monthly operational report' });
  await operations.getByRole('combobox', { name: 'Project', exact: true }).selectOption({ label: 'Regular campaign' });
  await expect(influencer).toContainText('Choose an Influencer project to see its task records.');
  await operations.getByRole('combobox', { name: 'Project', exact: true }).selectOption({ label: 'Creator campaign' });
  await page.reload();
  await expect(operations.getByRole('combobox', { name: 'Project', exact: true })).toHaveValue('influencer-project');
  await expect(influencer.getByRole('combobox', { name: 'Assignee' }).locator('option:checked')).toHaveText('Staff Demo');
  await expect(influencer.getByRole('link', { name: 'Approve creator draft' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
});

test('Boss reviews two portfolios, billing and influencer work', async ({ page }) => {
  test.setTimeout(75_000);
  await seedPortfolio(page, true);
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    const pm = state.users.find(user => user.role === 'Project Manager' && !user.isSuperAdmin)!;
    localStorage.setItem(JSON.stringify(['aitask_payment_followups',false,state.currentUser!.id]), JSON.stringify([{
      id: 'boss-note', client_id: 'billing-co', cycle_id: 'billing-dec', actor_id: pm.id, created_at: '2026-12-15T02:00:00Z', next_date: '2026-12-18', note: 'Spoke with client',
    }]));
    useStore.setState({clientPlans: state.clientPlans.map(plan => ({ ...plan, contractEndDate: '2026-12-26' }))});
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Company at a glance' })).toBeVisible();
  const overview = page.getByRole('region', { name: 'Financial overview' });
  await overview.getByText('Monthly collection comparison').click();
  const comparison=overview.locator('dl').filter({hasText:'2026-12'});
  await expect(comparison).toContainText(/Cash received.*500.00/);
  await expect(comparison).toContainText(/Billed.*5,000.00/);
  await expect(overview.getByText(/Expected in 30 days/)).toContainText('0.00');
  await overview.getByText('Monthly collection comparison').click();
  await expect(overview.getByRole('link', { name: /^Billed/ })).toContainText('5,000.00');
  await expect(overview.getByRole('link', { name: /^Collection rate/ })).toContainText('10.0%');
  await expect(overview.getByRole('heading', { name: /Outstanding aging/ })).toContainText('5,700.00');
  await overview.getByLabel('Billing month').fill('2026-11');
  await expect(overview.getByRole('link', { name: /^Outstanding/ })).toContainText('1,200.00');
  await overview.getByLabel('Billing month').fill('2026-12');
  await overview.getByText(/Revenue trend/).click();
  await overview.getByLabel('Trend period').selectOption('12');
  await expect(overview.getByRole('link', { name: '2026-01' })).toBeVisible();
  await overview.getByRole('button', { name: /Receipt details 2026-12/ }).click();
  await expect(overview.getByRole('link', { name: /PM Billing Co.*2026-12-13/ })).toContainText('500.00');
  await overview.getByText(/PM performance/).click();
  await expect(overview.getByRole('link', { name: 'Project Manager Demo', exact: true })).toHaveAttribute('href', /manage\?owner=/);
  await overview.getByRole('button', { name: /31\+ days/ }).click();
  await expect(overview.getByRole('link', { name: /PM Billing Co.*2026-11-01/ })).toBeVisible();
  await overview.getByLabel('Follow-up status').selectOption('missing');
  await expect(overview.getByText(/Collection follow-up/)).toContainText('(1)');
  await overview.getByRole('button',{ name: /8–14 days/ }).click();
  await expect(overview.getByText(/Next reminder.*2026-12-18/)).toBeVisible();
  await expect(overview.getByText(/^Project Manager Demo · /)).toBeVisible();
  await overview.getByLabel('Follow-up status').selectOption('missing');
  await expect(overview.getByText(/Collection follow-up/)).toContainText('(1)');
  await overview.getByRole('button', { name: 'All ages' }).click();
  await overview.getByLabel('Collection owner').selectOption('unassigned');
  await expect(overview.getByText(/Matching balance/)).toContainText('3,000.00');
  await expect(overview.getByRole('link', { name: /Foreign Billing Co.*2026-12-01/ })).toBeVisible();
  await expect(overview.getByRole('link', { name: /PM Billing Co.*2026-11-01/ })).toHaveCount(0);
  await overview.getByText(/Management alerts/).click();
  await expect(overview.getByRole('link', { name: /Renewal risk.*2026-12-26/ })).toBeVisible();
  await expect(overview.getByRole('link', { name: /31\+ days.*1,200/ })).toBeVisible();
  await overview.getByText('Management activity').click();
  await overview.getByLabel('Filter activity by company').selectOption('billing-co');
  await expect(overview.getByRole('link', { name: /Payment voided.*250/ })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await overview.getByRole('link', { name: /^Billed/ }).click();
  const report = page.getByRole('region', { name: 'Billing & payments', exact: true });
  await expect(report.getByRole('button', { name: /^Billed/ })).toContainText('5,000.00');
  await expect(report.getByRole('button', { name: /^Outstanding/ })).toContainText('4,500.00');
  await report.getByRole('tab', { name: 'Payment reminders' }).click();
  await expect(report.getByRole('region', { name: 'Outstanding from earlier months' })).toContainText('1,200.00');
  await expect(report.getByRole('region', { name: 'Outstanding in selected month' })).toContainText('Foreign Billing Co');
  await page.goto('/reports?view=monthly&reportMonth=2026-12');
  const influencer = page.getByRole('region', { name: 'Influencer project task record' });
  await expect(influencer).toContainText('Foreign project task');
  await expect(influencer).toContainText('Approve creator draft');
});

test('Finance sees scoped balances only with price access and keeps read-only follow-ups', async ({page}) => {
  await seedPortfolio(page);
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const { enablePasswordResetBypass } = await import('/src/lib/auth.ts');
    const state = useStore.getState();
    const staff = state.users.find(user => user.name === 'Staff Demo')!;
    enablePasswordResetBypass(staff.id);
    localStorage.setItem('aitask:release-notice:2026-11-start-wording:' + staff.id, 'acknowledged');
    useStore.setState({currentUser:{...staff, mustResetPassword:false}});
  });
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'My work',exact:true})).toBeVisible();
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    const staff = state.currentUser!;
    const actor = { ...staff, department:'Account & Finance', departments:['Account & Finance'], mustResetPassword:false,
      permissions:{viewAllTasks:true, viewReports:true, viewAssignedServiceClients:true, viewServicePrices:false} };
    useStore.setState({ currentUser:actor, users:state.users.map(u => u.id === actor.id ? actor : u),
      tasks:state.tasks.filter(task => task.id === 'influencer-job') });
  });
  await expect(page.getByRole('link',{name:'Team schedule'})).toBeVisible();
  await expect(page.getByText('Billed this month')).toHaveCount(0);
  await expect(page.getByRole('region',{name:'Collection review'})).toHaveCount(0);
  await page.getByText(/Deadline reminders/).click();
  await expect(page.getByRole('button',{name:/2026-12-09.*Approve creator draft/})).toBeVisible();
  await page.evaluate(async () => {
    const { useStore } = await import('/src/store/index.ts');
    const state = useStore.getState();
    const actor = { ...state.currentUser!,permissions:{...state.currentUser!.permissions,viewServicePrices:true} };
    useStore.setState({currentUser:actor,users:state.users.map(u => u.id === actor.id ? actor : u)});
  });
  await expect(page.getByRole('link',{name:/Billed this month/})).toContainText('2,000.00');
  await expect(page.getByRole('link',{name:/Outstanding this month/})).toContainText('1,500.00');
  const review=page.getByRole('region',{name:'Collection review'});
  await review.getByText(/Billing exceptions/).click();
  await expect(review.getByRole('link',{name:/Due without collector/})).toHaveCount(2);
  await expect(review).not.toContainText('Foreign');
  await expect(page.getByText(/Renewal tracker/)).toHaveCount(0);
  await page.getByRole('link',{name:/Earlier outstanding.*1,200/}).click();
  await expect(page.getByText('Payment voided',{exact:true}).first()).toBeVisible();
  await expect(page.getByRole('option',{name:'Foreign Billing Co'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Mark followed up',includeHidden:true})).toHaveCount(0);
  await page.getByRole('tab',{name:'Reconciliation'}).click();
  await page.getByRole('combobox',{name:'All periods'}).selectOption('all');
  await expect(page.getByRole('tab',{name:'Operations'})).toHaveCount(0);
  await expect(page.getByText(/Finance reconciliation centre/)).toHaveCount(0);
  await page.evaluate(async()=>{
    const { useStore }=await import('/src/store/index.ts');
    const actor=useStore.getState().currentUser!;
    useStore.setState({currentUser:{...actor,permissions:{...actor.permissions,verifyPayments:true}}});
  });
  await page.getByText(/Finance reconciliation centre/).click();
  await expect(page.getByRole('button',{name:/Download Excel template · 2/})).toBeVisible();
  await page.getByLabel('Preview Excel file').setInputFiles({name:'invalid.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('invalid')});
  await expect(page.getByText('Check the Excel template, format and size.')).toBeVisible();
});

test('PM exports only visible invoices and filtered overdue balances', async ({page})=>{
  await seedPortfolio(page);
  await page.goto('/reports?view=billing&billingMonth=2026-12');
  const exportButton = page.getByRole('button',{name:'Export filtered CSV'});
  async function download() {
    const event = page.waitForEvent('download');
    await exportButton.click();
    const file = await event;
    const {readFile} = await import('node:fs/promises');
    const csv = await readFile(await file.path(),'utf8');
    expect(csv).not.toContain('Foreign Billing Co');
    expect(csv.trim().split('\n')).toHaveLength(2);
    return csv;
  }
  const current = await download();
  expect(current).toContain('2026-12-01');
  expect(current).toContain('"500.00","1500.00"');
  await page.getByRole('tab',{name:'Reconciliation',exact:true}).click();
  await page.getByRole('combobox',{name:/All periods/}).selectOption('overdue');
  const age = page.getByRole('combobox',{name:'Days overdue'});
  await age.selectOption({label:'31+ days'});
  const older = await download();
  expect(older).toContain('2026-11-01');
  expect(older).toContain('"1200.00"');
  await age.selectOption({label:'1–7 days'});
  await expect(exportButton).toBeDisabled();
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('statement exports scoped monthly balances and multi-language PDF',async({page})=>{
  await seedPortfolio(page);
  await page.goto('/clients/billing-co?tab=payments');
  await page.locator('summary').filter({hasText:'Client statement'}).click();
  await page.getByLabel('Statement start').fill('2026-12-01');
  await page.getByLabel('Statement end').fill('2026-12-31');
  const {readFile}=await import('node:fs/promises');
  for (const type of ['CSV','PDF']) {
    const event = page.waitForEvent('download');
    await page.getByRole('button',{name:'Download '+type}).click();
    const data = await readFile(await (await event).path());
    if (type==='CSV') {
      const text=data.toString();
      expect(text).toContain('PM Billing Co');
      expect(text).toContain('"500.00","1500.00"');
      expect(text).not.toContain('2026-11-01');
      expect(text).not.toContain('Foreign Billing Co');
    } else {
      const {PDFDocument} = await import('pdf-lib');
      const pdf=await PDFDocument.load(data);
      expect(pdf.getPageCount()).toBe(1);
      expect(pdf.getTitle()).toContain('PM Billing Co');
    }
  }
  await page.getByLabel('Statement start').fill('2027-01-01');
  await expect(page.getByRole('button',{name:'Download PDF'})).toBeDisabled();
});

test('PM keeps the promise and collection owner when adding an internal note', async ({page})=>{
  await seedPortfolio(page);
  await page.goto('/reports?view=billing&billingView=reminders&billingCompany=billing-co#follow-billing-dec');
  const region=page.getByRole('region',{name:'Outstanding in selected month'});
  await region.getByLabel('Collection PIC').selectOption({label:'Project Manager Demo'});
  await region.getByLabel('Promised payment date').fill('2026-12-17');
  await region.getByLabel('Internal follow-up note').fill('Payment confirmed by phone');
  await region.getByRole('button',{name:'Mark followed up'}).click();
  await expect(region).toContainText('Last client contact');
  await region.getByLabel('Internal follow-up note').fill('Check bank statement');
  await region.getByRole('button',{name:'Mark followed up'}).click();
  await expect(region).toContainText('Check bank statement');
  await page.goto('/reports?view=billing&billingView=reconciliation&billingQueue=forecast');
  await page.getByLabel('Filter by collection PIC').selectOption({label:'Project Manager Demo'});
  await expect(page.getByText(/Matching records/)).toContainText('1,500.00');
  await expect(page.locator('summary').filter({hasText:'Promised payment date'})).toContainText('2026-12-17');
  await page.getByLabel('Filter by collection PIC').selectOption('-');
  await expect(page.getByText('No matching records.')).toBeVisible();
  await page.locator('select').filter({has:page.locator('option[value="mine"]')}).selectOption('mine');
  await expect(page.getByLabel('Filter by collection PIC')).toHaveCount(0);
  await expect(page.getByText(/Matching records/)).toContainText('1,500.00');
});

test('PM tracks a renewal across reload and closes the reminder only for that term',async({page})=>{
  await seedPortfolio(page);
  await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    useStore.setState({clientPlans:useStore.getState().clientPlans.map(p=>({...p,contractEndDate:'2026-12-22'}))});
  });
  await page.goto('/manage');
  const briefing=page.getByRole('region',{name:'Portfolio briefing'});
  await briefing.getByText(/Daily collection list/).click();
  await expect(briefing.getByRole('link',{name:/billing-dec.*Payment voided/})).toBeVisible();
  await briefing.getByText(/Client payment risk/).click();
  await expect(briefing.getByRole('link',{name:/Critical risk.*Days overdue 44/})).toBeVisible();
  await expect(briefing).not.toContainText('Foreign');
  const open=async()=>{
    await briefing.getByText(/Renewal tracker/).click();
    await briefing.locator('summary').filter({hasText:'Creator package'}).click();
  };
  await open();
  await briefing.getByText('Update renewal').click();
  await briefing.getByLabel('Renewal status').selectOption('negotiating');
  await briefing.getByLabel('Expected renewal value (MYR)').fill('3456.78');
  await briefing.getByText('Save renewal').click();
  await expect(briefing.getByText(/3,456.78/)).toBeVisible();
  await page.reload();
  await open();
  await expect(briefing.getByText(/3,456.78/)).toBeVisible();
  await briefing.getByText('Update renewal').click();
  await briefing.getByLabel('Renewal status').selectOption('declined');
  await expect(briefing.getByText('Save renewal')).toBeDisabled();
  await briefing.getByLabel('Reason for non-renewal').fill('New budget');
  await briefing.getByText('Save renewal').click();
  await expect(briefing.getByText(/New budget/)).toBeVisible();
  await expect(briefing).not.toContainText('Ends within 7 days');
  await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    useStore.setState({clientPlans:useStore.getState().clientPlans.map(p=>({...p,contractEndDate:'2026-12-29'}))});
  });
  await expect(briefing).toContainText('Ends within 14 days');
});

test('Preserve verification on a terms-only save on a verified invoice', async({page})=>{
  await seedPortfolio(page,true);
  await page.goto('/reports?view=billing&billingMonth=2026-12&billingCompany=billing-co');
  await page.locator('summary').filter({hasText:'Invoice and reconciliation · billing-dec'}).click();
  await expect(page.getByLabel('Verification status')).toHaveValue('verified');
  await page.getByLabel('Payment terms').fill('14 days');
  await page.getByRole('button',{name:'Save review'}).click();
  await expect(page.getByText('Invoice review saved')).toBeVisible();
  await page.reload();
  await page.locator('summary').filter({hasText:'Invoice and reconciliation · billing-dec'}).click();
  await expect(page.getByLabel('Payment terms')).toHaveValue('14 days');
  await expect(page.getByLabel('Verification status')).toHaveValue('verified');
});

test('Unissued months show coverage, separate expired exposure and link to advance receipts',async({page})=>{
  await seedPortfolio(page);
  await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    const state=useStore.getState();
    localStorage.setItem(JSON.stringify(['aitask_invoice_reviews',false,state.currentUser!.id]),'[]');
    useStore.setState({clientPlans:state.clientPlans.map(p=>({...p,contractEndDate:'2026-12-01'}))});
  });
  await page.goto('/manage');
  const review=page.getByRole('region',{name:'Collection review'});
  await expect(review.getByText(/Verification coverage/)).toContainText('0/2');
  await expect(review.getByText(/Expired contracts awaiting review/)).toContainText('2,700.00');
  await expect(review.getByText(/Verified outstanding/)).toContainText('0.00');
  await review.getByRole('link',{name:/Receipts before invoicing/}).click();
  await expect(page.getByText(/Matching records/)).toContainText('500.00');
});

test('Renewal refresh keeps the draft and blocks overwriting another decision', async({page})=>{
  await seedPortfolio(page);
  await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    useStore.setState({clientPlans:useStore.getState().clientPlans.map(p=>({...p,contractEndDate:'2026-12-22'}))});
  });
  await page.goto('/manage');
  await page.getByText(/Renewal tracker/).click();
  await page.locator('summary').filter({hasText:'Creator package'}).click();
  await page.getByText('Update renewal').click();
  await page.getByLabel('Expected renewal value (MYR)').fill('999.99');
  await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    const actor=useStore.getState().currentUser!.id;
    localStorage.setItem(JSON.stringify(['aitask_plan_renewals',false,actor]),JSON.stringify([{
      id:'new',actor_id:'boss',plan_id:'billing-plan',client_id:'billing-co',term_end:'2026-12-22',
      stage:'renewed',revision:1,expected_minor:100000,created_at:new Date().toISOString()
    }]));
  });
  await page.getByRole('button',{name:'Refresh renewals'}).click();
  await expect(page.getByText('Check the latest renewal history before retrying.')).toBeVisible();
  await expect(page.getByLabel('Expected renewal value (MYR)')).toHaveValue('999.99');
  await expect(page.getByText('Save renewal')).toBeDisabled();
});

test('Boss previews the filtered Excel without writing and exports management reports',async({page})=>{
  await seedPortfolio(page,true);
  await page.goto('/reports?view=billing&billingView=reconciliation&billingQueue=all');
  await page.getByText(/Finance reconciliation centre/).click();
  await page.getByLabel('Search template rows').fill('PM Billing Co');
  await page.getByLabel('First service month').fill('2026-12');
  await expect(page.getByRole('button',{name:/Download Excel template · 1/})).toBeVisible();
  await page.getByLabel('First service month').fill('2026-11');
  const excel=page.waitForEvent('download');
  await page.getByRole('button',{name:/Download Excel template · 2/}).click();
  const file=await excel;
  await page.getByLabel('Preview Excel file').setInputFiles(await file.path());
  await expect(page.getByText('Rows needing review · 0/2')).toBeVisible();
  await expect(page.getByRole('link',{name:'Open billing record',exact:true})).toHaveCount(2);
  await page.goto('/reports?view=operations');
  await expect(page.getByText('Net invoiced').locator('..')).toContainText('5,000');
  await expect(page.getByText('Cash received',{exact:true}).locator('..')).toContainText('500');
  await page.getByLabel('Report month').fill('2026-11');
  await expect(page.getByText('Net invoiced').locator('..')).toContainText('1,200');
  for(const [label,ext] of [['Excel','xlsx'],['PDF','pdf']]){
    const download=page.waitForEvent('download');
    await page.getByRole('button',{name:'Download management '+label}).click();
    const saved=await download;
    expect(saved.suggestedFilename()).toBe('AiTask-2026-11.'+ext);
    expect(await saved.failure()).toBeNull();
  }
  await page.goto('/notifications');
  await expect(page.getByRole('region',{name:'Action centre'})).toBeVisible();
});

test('PM operations scopes clients and keeps management exports private on mobile',async({page})=>{
  await seedPortfolio(page);
  await page.setViewportSize({width:375,height:812});
  await page.goto('/reports?view=operations');
  await page.getByText(/Client health ·/).click();
  const panel=page.locator('#reports-panel-operations');
  await expect(panel.getByRole('link',{name:'PM Billing Co'})).toBeVisible();
  await expect(panel).not.toContainText('Foreign Billing Co');
  await expect(panel.getByRole('button',{name:/Download management/})).toHaveCount(0);
  await panel.getByText(/Staff capacity ·/).click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
});

test('HOD operations exposes team capacity without portfolio or financial details',async({page})=>{
  await seedPortfolio(page);
  await page.evaluate(async()=>{
    const { useStore }=await import('/src/store/index.ts');
    const { enablePasswordResetBypass }=await import('/src/lib/auth.ts');
    const state=useStore.getState();
    const hod=state.users.find(u=>u.role==='HOD')!;
    enablePasswordResetBypass(hod.id);
    const actor={...hod,mustResetPassword:false,permissions:{...hod.permissions,viewReports:true}};
    useStore.setState({currentUser:actor,users:state.users.map(u=>u.id===actor.id?actor:u)});
  });
  await page.goto('/reports?view=operations');
  const panel=page.locator('#reports-panel-operations');
  await expect(panel.getByText(/Staff capacity ·/)).toBeVisible();
  await expect(panel).not.toContainText(/Net invoiced|Package delivery|Client health|Renewal forecast/);
});

test('PM records a 61–90 day estimate and sees it move out of forecast on renewal',async({page})=>{
  await seedPortfolio(page);
  await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    const state=useStore.getState();
    useStore.setState({clientPlans:state.clientPlans.map(p=>({...p,contractEndDate:'2027-02-28'}))});
  });
  await page.goto('/reports?view=operations');
  const report=page.locator('#reports-panel-operations');
  await report.getByText(/Renewal forecast ·/).click();
  const bucket=report.getByRole('row').filter({hasText:'61–90'});
  await expect(bucket.getByRole('cell').last()).toHaveText('1');
  await report.getByText(/Renewal tracker ·/).click();
  await report.locator('summary').filter({hasText:'Creator package'}).click();
  await report.getByText('Update renewal').click();
  await report.getByLabel('Expected renewal value (MYR)').fill('4123.45');
  await report.getByText('Save renewal').click();
  await expect(bucket).toContainText('4,123.45');
  await report.getByText('Update renewal').click();
  await report.getByLabel('Renewal status').selectOption('renewed');
  await report.getByText('Save renewal').click();
  await expect(bucket.getByRole('cell').nth(1)).toHaveText('0');
  await page.reload();
  await report.getByLabel('Report month').fill('2027-02');
  await report.getByText(/PM renewal rate ·/).click();
  await expect(report.getByRole('cell',{name:'100%'})).toBeVisible();
});

test('Inbox opens secondary staff overdue work and keeps PM-only reports hidden',async({page})=>{
  await seedPortfolio(page);
  await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    const {enablePasswordResetBypass}=await import('/src/lib/auth.ts');
    const staff=useStore.getState().users.find(u=>u.name==='Staff Demo')!;
    enablePasswordResetBypass(staff.id);
    localStorage.setItem('aitask:release-notice:2026-11-start-wording:'+staff.id,'acknowledged');
    useStore.setState({currentUser:{...staff,mustResetPassword:false}});
  });
  await page.goto('/notifications');
  const centre=page.getByRole('region',{name:'Action centre'});
  await centre.getByText(/My overdue assignments ·/).click();
  await centre.getByRole('link',{name:/Approve creator draft/}).click();
  await expect(page).toHaveURL(/tasks\?taskId=influencer-job/);
  await expect(page.getByText('Approve creator draft',{exact:true}).first()).toBeVisible();
  await page.goto('/reports?view=operations');
  await expect(page.getByRole('heading',{name:'Reports',exact:true})).toBeVisible();
  await expect(page.locator('#reports-panel-operations')).toHaveCount(0);
});

test('Excel preview keeps source row numbers, rejects formulas and links back to the exact invoice',async({page})=>{
  await seedPortfolio(page,true);
  await page.goto('/reports?view=billing&billingView=reconciliation&billingQueue=all');
  await page.getByText(/Finance reconciliation centre/).click();
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:/Download Excel template/}).click();
  const {readFile}=await import('node:fs/promises');
  const {zipSync,unzipSync,strFromU8,strToU8}=await import('fflate');
  const book=unzipSync(await readFile(await (await download).path()));
  const path='xl/worksheets/sheet1.xml';
  const sheet=strFromU8(book[path]);
  const upload=async(xml:string)=>{
    book[path]=strToU8(xml);
    await page.getByLabel('Preview Excel file').setInputFiles({name:'test.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(zipSync(book))});
  };
  await upload(sheet.replace('<is>','<f>1+1</f><is>'));
  await expect(page.getByText('Check the Excel template, format and size.')).toBeVisible();
  await upload(sheet.replace(/r="([A-H]?)4"/g,(_,col)=>'r="'+col+'7"').replace('Foreign Billing Co','Wrong company'));
  await expect(page.getByText('Rows needing review · 1/3')).toBeVisible();
  const preview=page.locator('details').filter({hasText:'Finance reconciliation centre'});
  await expect(preview.getByText(/^#7 ·/)).toBeVisible();
  await expect(preview.locator('li').filter({hasText:'Wrong company'}).getByRole('link')).toHaveCount(0);
  await preview.locator('li').filter({hasText:'billing-dec'}).getByRole('link').click();
  await expect(page).toHaveURL(/billingCompany=billing-co#invoice-billing-dec/);
  await expect(page.locator('#invoice-billing-dec')).toBeInViewport();
});

test('Phase 8 imports a partial receipt and credit only once after confirmation',async({page})=>{
  await seedPortfolio(page,true);
  const bytes=await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    localStorage.removeItem(JSON.stringify(['aitask_invoice_reviews',false,useStore.getState().currentUser.id]));
    const {workbook}=await import('/src/lib/portalWorkbook.ts');
    const {header}=await import('/src/lib/financePreview.ts');
    const file=workbook([header,['billing-nov','PM Billing Co','2026-11-01','MY-11','2026-11-02','2026-11-30','1200','0','100','2026-11-15','MY-REF','50','Discount']]);
    return Array.from(new Uint8Array(await file.arrayBuffer()));
  });
  await page.goto('/reports?view=billing&billingView=reconciliation&billingQueue=all');
  const upload=async()=>{
    await page.getByText(/Finance reconciliation centre/).click();
    await page.getByLabel('Preview Excel file').setInputFiles({name:'test.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(bytes)});
  };
  await upload();
  const button=page.getByRole('button',{name:'Confirm and import'});
  await expect(button).toBeDisabled();
  await page.getByLabel(/I checked the entire file/).check();
  await button.click();
  await expect(page.getByText(/Imported batch/)).toBeVisible();
  await page.reload();
  await upload();
  await expect(button).toBeDisabled();
  await expect(page.getByText(/Possible duplicate receipt/).first()).toBeVisible();
  expect(await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    const s=useStore.getState();
    return [s.serviceCyclePayments.filter(p=>p.reference==='MY-REF').map(p=>p.amountMinor),
      JSON.parse(localStorage.getItem(JSON.stringify(['aitask_invoice_reviews',false,s.currentUser.id]))).map(r=>r.credit_minor)];
  })).toEqual([[10000],[5000]]);
});

test('Phase 8 PM follows up, checks data quality and records month decisions',async({page})=>{
  await seedPortfolio(page);
  await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    const s=useStore.getState();
    const c=s.serviceCycles[1];
    useStore.setState({clientPlans:s.clientPlans.map(p=>({...p,contractEndDate:'2027-01-01'})),
      serviceCycles:s.serviceCycles.map(m=>m.id===c.id?{...m,serviceItems:[{id:'post',name:'Post',quantity:1}]}:m),
      deliverables:[{id:'out',cycleId:c.id,clientId:c.clientId,planId:c.planId,serviceItemId:'post',title:'Post A',status:'Delivered',taskIds:[],sequence:1,attachments:[]}]});
  });
  await page.goto('/reports?view=operations');
  const report=page.locator('#reports-panel-operations');
  await report.getByText(/Data quality ·/).click();
  await expect(report.getByRole('cell',{name:'Missing client start date'})).toBeVisible();
  await expect(report).not.toContainText('Foreign Billing Co');
  await report.getByText(/Renewal tracker ·/).click();
  await report.locator('summary').filter({hasText:'Creator package'}).click();
  await report.getByText('Update renewal').click();
  await report.getByLabel('Renewal owner').selectOption({index:1});
  await report.getByLabel('Next follow-up').fill('2026-12-14');
  await report.getByText('Save renewal').click();
  await expect(report.locator('summary').filter({hasText:'Creator package'})).toContainText('Follow-up due');
  await report.getByText(/Month closing centre/).click();
  await report.getByLabel('Choose service month').selectOption('billing-nov');
  await report.getByLabel('Month action').selectOption('duplicate');
  await report.getByLabel('Select delivery').selectOption('out');
  await expect(report.getByText('Confirm decision')).toBeDisabled();
  await report.getByLabel('Decision reason').fill('Check November scope');
  await report.getByText('Confirm decision').click();
  await expect(report.getByText(/Possible duplicate · Post A/)).toBeVisible();
  await report.getByLabel('Month action').selectOption('reopen');
  await report.getByLabel('Select delivery').selectOption('out');
  await report.getByLabel('Decision reason').fill('Client requests changes');
  await report.getByText('Confirm decision').click();
  await expect(report.getByText(/Reopen delivery and month · Post A/)).toBeVisible();
  await expect(report.getByLabel('Choose service month').locator('option:checked')).toContainText('Published');
});

for(const width of [390,1366]) test('Click audit PM renewal and historical delivery '+width,async({page})=>{
  await page.setViewportSize({width,height:844});
  await seedPortfolio(page);
  await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    const s=useStore.getState();
    useStore.setState({clientPlans:s.clientPlans.map(p=>({...p,contractEndDate:'2026-12-22'})),
      serviceCycles:s.serviceCycles.map(c=>({...c,serviceItems:[{id:'post',name:'Post',quantity:1,unitPriceMinor:100}]}))});
    localStorage.setItem(JSON.stringify(['aitask_plan_renewals',false,s.currentUser.id]),JSON.stringify([{id:'follow',actor_id:s.currentUser.id,revision:1,client_id:'billing-co',plan_id:'billing-plan',term_end:'2026-12-22',stage:'review',next_date:'2026-12-14',expected_minor:null,created_at:'2026-12-10'}]));
  });
  await page.goto('/notifications');
  await page.getByText(/Needs follow-up/).first().click();
  await page.getByRole('link',{name:/Follow-up due.*Creator package|Creator package.*Follow-up due/}).first().click();
  await expect(page.getByText('Update renewal')).toBeInViewport();
  await page.getByText('Open plan settings').click();
  await expect(page.getByText('Plan settings',{exact:true})).toBeInViewport();
  await expect(page.getByRole('button',{name:'Edit plan',exact:true})).toBeVisible();
  await page.goBack();
  await expect(page.getByText('Update renewal')).toBeVisible();
  await page.getByLabel('Report month').fill('2026-11');
  await page.getByText(/Package delivery ·/).click();
  await page.getByRole('row').filter({hasText:'2026-11-01'}).getByRole('link').click();
  await expect(page).toHaveURL(/clients\/billing-co\?cycleId=billing-nov/);
  await expect(page.getByRole('region',{name:'Monthly company record'}).getByRole('combobox')).toHaveValue('billing-nov');
  await page.goBack();
  await expect(page.getByLabel('Report month')).toHaveValue('2026-11');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('Click audit Boss queues, month closing return and invoice destination',async({page})=>{
  await seedPortfolio(page,true);
  await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    const s=useStore.getState();
    useStore.setState({clientPlans:s.clientPlans.map(p=>({...p,contractEndDate:'2026-12-20'}))});
    localStorage.removeItem(JSON.stringify(['aitask_invoice_reviews',false,s.currentUser.id]));
  });
  await page.goto('/notifications');
  await page.getByRole('link',{name:/Ending within 30 days · 1/}).click();
  await expect(page.getByLabel('Contract filter')).toHaveValue('ending');
  await expect(page.locator('summary').filter({hasText:'Creator package'})).toBeVisible();
  await page.goBack();
  await page.getByRole('link',{name:/Follow-up due · 0/}).click();
  await expect(page.getByLabel('Contract filter')).toHaveValue('due');
  await expect(page.locator('summary').filter({hasText:'Creator package'})).toHaveCount(0);
  await page.getByText(/Month closing centre/).click();
  await page.getByLabel('Month status').selectOption('Completed');
  await page.getByLabel('Choose service month').selectOption('billing-nov');
  await page.getByText('Open deliveries, carry forward and add-ons').click();
  await expect(page.getByRole('region',{name:'Monthly company record'}).getByRole('combobox')).toHaveValue('billing-nov');
  await page.goBack();
  await expect(page.getByLabel('Choose service month')).toHaveValue('billing-nov');
  await expect(page.getByLabel('Month status')).toHaveValue('Completed');
  await page.getByText(/Data quality ·/).click();
  await page.getByRole('row').filter({hasText:'Unverified billing record'}).getByRole('link',{name:/PM Billing Co · 2026-11-01/}).click();
  await expect(page.locator('#invoice-billing-nov')).toBeInViewport();
});

test('Boss signs a verified service month and retains the closing note',async({page})=>{
  await seedPortfolio(page,true);
  for(const first of [true,false]){
    await page.goto('/reports?view=billing&billingView=reconciliation&billingQueue=all');
    await page.getByText(/Finance reconciliation centre/).click();
    await page.locator('summary').filter({hasText:'Finance month close'}).click();
    await page.getByLabel('Service month to review').fill('2026-11');
    if(first){
      await page.getByLabel('Closing note').fill('November checked');
      await page.getByRole('button',{name:'Confirm month review'}).click();
    }
    await expect(page.getByText('Signed off',{exact:true})).toBeVisible();
    await expect(page.getByText(/November checked/)).toBeVisible();
  }
});

test('PM portfolio actions link to the selected renewal',async({page})=>{
  await seedPortfolio(page);
  await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    useStore.setState({clientPlans:useStore.getState().clientPlans.map(p=>({...p,contractEndDate:'2026-12-22'}))});
  });
  await page.goto('/reports?view=operations&actionKind=Ends%20within%207%20days&actionCompany=billing-co');
  await page.getByRole('link',{name:/Ends within 7 days.*PM Billing Co/}).first().click();
  await expect(page).toHaveURL(/renewalPlan=billing-plan/);
});

test('Bank matching excludes voids and opens the exact invoice',async({page})=>{
  await seedPortfolio(page,true);
  await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    useStore.setState({serviceCyclePayments:useStore.getState().serviceCyclePayments.map(p=>({...p,reference:'BANK9'}))});
  });
  await page.goto('/reports?view=billing&billingView=reconciliation&billingQueue=all');
  await page.getByText(/Finance reconciliation centre/).click();
  await page.locator('summary').filter({hasText:'Bank matching'}).click();
  await page.getByLabel(/Paste three columns/).fill('2026-12-13\t500.00\tbank9\n2026-12-13\t250\tBANK9');
  await expect(page.getByText(/#2 · No receipt found/)).toBeVisible();
  await page.getByText(/#1 · Exact match/).getByRole('link').click();
  await expect(page.locator('#invoice-billing-dec')).toBeInViewport();
});

test('PM can return from a missing deadline to the scoped portfolio queue',async({page})=>{
  await seedPortfolio(page);
  await page.evaluate(async()=>{
    const {useStore}=await import('/src/store/index.ts');
    useStore.setState({tasks:useStore.getState().tasks.map(task=>({...task,dueDate:''}))});
  });
  const queue='/reports?view=operations&actionKind=Missing%20due%20date&actionCompany=billing-co';
  await page.goto(queue);
  const link=page.getByRole('link',{name:/Missing due date.*Approve creator draft/});
  await expect(page.getByRole('link',{name:/Missing due date.*Foreign project task/})).toHaveCount(0);
  await link.click();
  await expect(page.getByRole('dialog',{name:'Approve creator draft'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(link).toBeVisible();
  await expect(page.getByLabel('Action type')).toHaveValue('Missing due date');
});
