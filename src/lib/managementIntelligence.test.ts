import { describe, expect, it } from 'vitest';
import type { ClientServicePlan, Deliverable, Project, ServiceCycle, Task, User } from '../types';
import {
  getManagementAttentionItems,
  getManagementSnapshot,
  getMonthlyOperationalReport,
  getOverdueDeliverables,
  getSharedEmployeeWorkload,
} from './managementIntelligence';

const now = new Date('2026-10-21T12:00:00.000Z');

const user = (id: string, role: User['role'], name = id): User => ({
  id,
  name,
  email: `${id}@example.test`,
  role,
  departments: ['Operation'],
});

const project = (id: string, status: Project['status'] = 'Active', projectManagerIds = ['pm-a']): Project => ({
  id,
  clientId: `client-${id}`,
  clientName: `Client ${id}`,
  projectName: `Project ${id}`,
  services: ['Social Media'],
  startDate: '2026-10-01',
  deadline: '2026-11-30',
  status,
  projectManagerIds,
});

const task = (id: string, projectId: string, overrides: Partial<Task> = {}): Task => ({
  id,
  clientId: `client-${projectId}`,
  projectId,
  clientName: `Client ${projectId}`,
  projectName: `Project ${projectId}`,
  serviceType: 'Social Media',
  title: `Task ${id}`,
  description: '',
  department: 'Operation',
  assignedTo: 'staff-a',
  createdBy: 'pm-a',
  startDate: '2026-10-01',
  dueDate: '2026-10-20',
  priority: 'High',
  status: 'In Progress',
  completionPercentage: 0,
  isCompleted: false,
  revisionCount: 0,
  clientApprovalStatus: 'Pending',
  isRecurring: false,
  ...overrides,
});

const plan = (id: string, overrides: Partial<ClientServicePlan> = {}): ClientServicePlan => ({
  id,
  clientId: `client-${id}`,
  clientName: `Client ${id}`,
  name: `Monthly ${id}`,
  origin: 'custom',
  revision: 1,
  status: 'Active',
  currency: 'MYR',
  serviceItems: [],
  discountType: 'none',
  discountValue: 0,
  taxRateBps: 0,
  startDate: '2026-10-01',
  billingDay: 30,
  contractEndDate: '2026-10-24',
  createdBy: 'boss',
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  ...overrides,
});

const cycle = (id: string, clientId: string, periodEnd: string): ServiceCycle => ({
  id,
  clientId,
  clientName: clientId,
  planId: `plan-${clientId}`,
  planRevision: 1,
  periodStart: '2026-10-01',
  periodEnd,
  status: 'Published',
  currency: 'MYR',
  serviceItems: [],
    discountType: 'none',
  discountValue: 0,
  taxRateBps: 0,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
});

const deliverable = (id: string, clientId: string, cycleId: string, overrides: Partial<Deliverable> = {}): Deliverable => ({
  id,
  clientId,
  clientName: clientId,
  planId: `plan-${clientId}`,
  cycleId,
  serviceItemId: 'service-1',
  sequence: 1,
  title: `Deliverable ${id}`,
  status: 'In Progress',
  taskIds: [],
  attachments: [],
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  ...overrides,
});

describe('management intelligence', () => {
  it('counts company metrics from visible records and counts multi-PM projects once', () => {
    const projects = [project('a', 'Active', ['pm-a', 'pm-b']), project('b', 'Completed', ['pm-b'])];
    const tasks = [task('late', 'a'), task('waiting', 'a', { status: 'Waiting Approval', dueDate: '2026-10-25' })];
    const snapshot = getManagementSnapshot({
      projects,
      tasks,
      deliverables: [],
      clientPlans: [plan('a')],
      serviceCycles: [],
      users: [user('pm-a', 'Project Manager', 'PM A'), user('pm-b', 'Project Manager', 'PM B')],
      now,
    });

    expect(snapshot.activeProjects).toBe(1);
    expect(snapshot.completedProjects).toBe(1);
    expect(snapshot.atRiskProjects).toBe(1);
    expect(snapshot.overdueTasks).toBe(1);
    expect(snapshot.pendingApprovals).toBe(1);
    expect(snapshot.projectManagers.find(row => row.member.id === 'pm-a')).toMatchObject({ projects: 1, overdueTasks: 1 });
    expect(snapshot.projectManagers.find(row => row.member.id === 'pm-b')).toMatchObject({ projects: 2, overdueTasks: 1 });
  });

  it('uses cycle end dates for overdue deliverables', () => {
    const overdue = deliverable('late', 'client-a', 'cycle-a');
    const current = deliverable('current', 'client-a', 'cycle-b');
    expect(getOverdueDeliverables([overdue, current], [cycle('cycle-a', 'client-a', '2026-10-20'), cycle('cycle-b', 'client-a', '2026-10-30')], now).map(item => item.id)).toEqual(['late']);
  });

  it('deduplicates attention items across risk, review, and renewal signals', () => {
    const items = getManagementAttentionItems({
      persona: 'boss',
      projects: [project('a')],
      tasks: [task('late', 'a')],
      deliverables: [],
      clientPlans: [plan('a')],
      serviceCycles: [],
      now,
    });
    expect(new Set(items.map(item => item.id)).size).toBe(items.length);
    expect(items.some(item => item.id === 'project-risk:a')).toBe(true);
    expect(items.some(item => item.id === 'renewal:a')).toBe(true);
  });

  it('keeps PM signals scoped and surfaces waiting reviews for production roles', () => {
    const pmItems = getManagementAttentionItems({
      persona: 'projectManager',
      userId: 'pm-a',
      projects: [project('a')],
      tasks: [task('review', 'a', { status: 'Waiting Approval', dueDate: '2026-10-25' })],
      deliverables: [],
      clientPlans: [plan('a')],
      serviceCycles: [],
      now,
    });
    expect(pmItems.every(item => !item.title.includes('Project b'))).toBe(true);

    const staffItems = getManagementAttentionItems({
      persona: 'production',
      userId: 'staff-a',
      projects: [],
      tasks: [task('review', 'a', { status: 'Waiting Approval', dueDate: '2026-11-20' })],
      deliverables: [],
      clientPlans: [],
      serviceCycles: [],
      now,
    });
    expect(staffItems.some(item => item.id === 'task:review' && item.detail === 'Waiting review')).toBe(true);
  });

  it('keeps shared workload aggregate and labels deadline pressure as estimated', () => {
    const shared = getSharedEmployeeWorkload(
      [task('shared', 'a', { assignedTo: 'staff-a', secondaryAssigneeId: 'staff-b', dueDate: '2026-10-01' })],
      [user('staff-a', 'Staff', 'Staff A'), user('staff-b', 'Staff', 'Staff B')], now);
    expect(shared.map(person => [person.open, person.overdue])).toEqual([[1, 1], [1, 1]]);
    const summaries = getSharedEmployeeWorkload(
      [task('one', 'a', { assignedTo: 'staff-a', dueDate: '2026-10-22' }), task('two', 'b', { assignedTo: 'staff-a', dueDate: '2026-10-23' })],
      [user('staff-a', 'Staff', 'Staff A')],
      now,
    );
    // Same rule as the Team workload table's week view: 2 due this week is still available.
    expect(summaries[0]).toMatchObject({ open: 2, dueSoon: 2, projects: 2, signal: 'available' });
    const overdue = getSharedEmployeeWorkload([task('late', 'a', { assignedTo: 'staff-a', dueDate: '2026-10-01' })], [user('staff-a', 'Staff', 'Staff A')], now);
    expect(overdue[0].signal).toBe('attention');
    // Next week's work is outside the work week the table uses.
    const nextWeek = getSharedEmployeeWorkload([task('later', 'a', { assignedTo: 'staff-a', dueDate: '2026-10-27' })], [user('staff-a', 'Staff', 'Staff A')], now);
    expect(nextWeek[0].dueSoon).toBe(0);
    // Twelve open tasks are busy even when none is due this week.
    const backlog = getSharedEmployeeWorkload(Array.from({ length: 12 }, (_, index) => task(`b${index}`, 'a', { assignedTo: 'staff-a', dueDate: '2026-12-15' })), [user('staff-a', 'Staff', 'Staff A')], now);
    expect(backlog[0]).toMatchObject({ open: 12, dueSoon: 0, signal: 'busy' });
  });

  it('keeps monthly report boundaries inclusive and prevents duplicate project rows', () => {
    const report = getMonthlyOperationalReport({
      month: now,
      projects: [project('a')],
      tasks: [
        task('completed', 'a', { isCompleted: true, status: 'Completed', completedAt: '2026-10-01T10:00:00.000Z', dueDate: '2026-10-01' }),
        task('open', 'a', { dueDate: '2026-10-31' }),
      ],
      deliverables: [deliverable('delivered', 'client-a', 'cycle-a', { status: 'Delivered', deliveredAt: '2026-10-31T12:00:00.000Z' })],
      clientPlans: [plan('a', { nextCycleStart: '2026-10-30' })],
      serviceCycles: [cycle('cycle-a', 'client-a', '2026-10-31')],
      now,
    });
    expect(report.completedTasks).toBe(1);
    expect(report.outstandingTasks).toBe(1);
    expect(report.completedDeliverables).toBe(1);
    expect(report.renewals).toBe(1);
    expect(report.projectRows).toHaveLength(1);
  });
});


describe('contracts and past months', () => {
  const report = (month: Date, extra: Partial<Parameters<typeof getMonthlyOperationalReport>[0]>, today = new Date(2026, 11, 16, 10)) => getMonthlyOperationalReport({
    projects: [], tasks: [], deliverables: [], clientPlans: [], serviceCycles: [], now: today, month, ...extra,
  });
  const december = new Date(2026, 11, 1);
  const november = new Date(2026, 10, 1);

  it('counts a contract that ends, not the next monthly cycle', () => {
    const running = plan('a', { nextCycleStart: '2027-01-01', contractEndDate: '2027-05-01' });
    expect(getManagementSnapshot({ projects: [], tasks: [], deliverables: [], clientPlans: [running], serviceCycles: [], now: new Date(2026, 11, 16) }).upcomingRenewals).toBe(0);
    const ending = { nextCycleStart: '2027-01-01', contractEndDate: '2026-12-22' };
    expect(report(december, { clientPlans: [plan('a', ending)] }).renewals).toBe(1);
    expect(report(december, { clientPlans: [plan('a', { ...ending, status: 'Ended' }), plan('b', { ...ending, status: 'Draft' })] }).renewals).toBe(0);
  });

  it('counts work finished in a past month even when it was due or edited later', () => {
    const past = report(november, { tasks: [task('t', 'a', { status: 'Completed', isCompleted: true, completedAt: '2026-11-28T04:00:00.000Z', dueDate: '2026-12-05', updatedAt: '2026-12-02T04:00:00.000Z' })] });
    expect(past).toMatchObject({ completedTasks: 1, isPast: true });
    expect(report(december, {}).isPast).toBe(false);
  });

  it('leaves out draft months and counts a month that crosses two only once', () => {
    const crossing = { ...cycle('c', 'client-a', '2026-12-14'), periodStart: '2026-11-15', status: 'Published' as const };
    const draft = { ...cycle('d', 'client-a', '2026-12-31'), periodStart: '2026-12-01', status: 'Draft' as const };
    const items = { serviceCycles: [crossing, draft], deliverables: [deliverable('x', 'client-a', 'c'), deliverable('y', 'client-a', 'd')] };
    expect(report(november, items).totalDeliverables).toBe(1);
    expect(report(december, items).totalDeliverables).toBe(0);
  });

  it('counts late deliverables of a company with two projects once', () => {
    const ended = { ...cycle('c', 'client-a', '2026-12-10'), periodStart: '2026-12-01', status: 'Published' as const };
    const result = report(december, { projects: [project('a'), { ...project('b'), clientId: 'client-a' }], serviceCycles: [ended], deliverables: [deliverable('x', 'client-a', 'c')] });
    expect(result.overdueItems).toBe(1);
  });
});

describe('past deliverables needing the Project Manager', () => {
  const now = new Date(2026, 10, 2);
  const cycle = (status: 'Draft' | 'Published') => ({ id: `c-${status}`, clientId: 'co', clientName: 'Co', planId: 'p', planRevision: 1, periodStart: '2026-09-01', periodEnd: '2026-09-30', status, currency: 'MYR', serviceItems: [], discountType: 'none', discountValue: 0, taxRateBps: 0, createdAt: '', updatedAt: '' }) as ServiceCycle;
  const deliverable = (cycleId: string, extra: Partial<Deliverable> = {}) => ({ id: `d-${cycleId}`, clientId: 'co', clientName: 'Co', planId: 'p', cycleId, serviceItemId: 'i', sequence: 1, title: 'Video 1', status: 'Planned', taskIds: [], createdAt: '', updatedAt: '', ...extra }) as Deliverable;
  const task = (extra: Partial<Task>) => ({ id: 't', title: 'Work', clientId: 'co', clientName: 'Co', status: 'Completed', isCompleted: true, completedAt: '2026-09-20T03:00:00Z', startDate: '2026-09-01', ...extra }) as Task;

  it('flags a published past month with no finished work', () => {
    expect(getOverdueDeliverables([deliverable('c-Published')], [cycle('Published')], now, [])).toHaveLength(1);
  });
  it('skips months that were never published', () => {
    expect(getOverdueDeliverables([deliverable('c-Draft')], [cycle('Draft')], now, [])).toHaveLength(0);
  });
  it('skips a delivery whose linked tasks are all done', () => {
    expect(getOverdueDeliverables([deliverable('c-Published', { taskIds: ['t'] })], [cycle('Published')], now, [task({})])).toHaveLength(0);
  });
  it('skips an unlinked delivery when the company finished that month with nothing open', () => {
    expect(getOverdueDeliverables([deliverable('c-Published')], [cycle('Published')], now, [task({})])).toHaveLength(0);
  });
  it('still flags it while the company has open work from that month', () => {
    expect(getOverdueDeliverables([deliverable('c-Published')], [cycle('Published')], now,
      [task({}), task({ id: 'open', status: 'In Progress', isCompleted: false, completedAt: undefined })])).toHaveLength(1);
  });
});
