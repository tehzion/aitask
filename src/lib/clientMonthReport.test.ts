import { describe, expect, it } from 'vitest';
import type { Deliverable, ServiceCycle, Task } from '../types';
import { buildClientMonthReport, getClosedReportMonths, parseReportMonth } from './clientMonthReport';

const task = (id: string, extra: Partial<Task>) => ({
  id, title: id, clientId: 'c1', clientName: 'Acme', visibility: 'client-visible', status: 'In Progress', isCompleted: false, dueDate: '', ...extra,
} as Task);

describe('client month report dates', () => {
  it('counts on-time by the local day and lists only work still ahead', () => {
    const base = { clientName: 'Acme', clientId: 'c1', visibility: 'client-visible', title: 't' };
    const tasks = [
      { ...base, id: 'late', status: 'Completed', isCompleted: true, dueDate: '2026-12-10', completedAt: '2026-12-10T18:00:00Z' },
      { ...base, id: 'overdue', status: 'In Progress', isCompleted: false, dueDate: '2026-12-05' },
      { ...base, id: 'ahead', status: 'In Progress', isCompleted: false, dueDate: '2026-12-28' },
    ] as unknown as Task[];
    const report = buildClientMonthReport({ id: 'c1', clientName: 'Acme' }, '2026-12', tasks, [], [], new Date(2026, 11, 20, 12));
    expect(report.onTime).toEqual({ measured: 1, onTime: 0 });
    expect(report.comingUp.map(task => task.id)).toEqual(['ahead']);
  });
});

describe('client month report', () => {
  it('summarises one month of client-visible work', () => {
    const tasks = [
      task('on-time', { status: 'Completed', isCompleted: true, completedAt: '2026-11-10T09:00:00', dueDate: '2026-11-12', clientRating: { stars: 5, ratedBy: 'c', ratedAt: '2026-11-11T09:00:00' },
        approvalHistory: [{ id: 'a1', userId: 'c', status: 'Rejected', createdAt: '2026-11-05T09:00:00' }, { id: 'a2', userId: 'c', status: 'Approved', createdAt: '2026-11-11T09:00:00' }] }),
      task('late', { status: 'Completed', isCompleted: true, completedAt: '2026-11-20T09:00:00', dueDate: '2026-11-18', clientRating: { stars: 3, ratedBy: 'c', ratedAt: '2026-11-21T09:00:00' } }),
      task('internal', { status: 'Completed', isCompleted: true, completedAt: '2026-11-15T09:00:00', visibility: 'internal' }),
      task('october', { status: 'Completed', isCompleted: true, completedAt: '2026-10-30T09:00:00' }),
      task('other-client', { clientId: 'c2', clientName: 'Beta', status: 'Completed', isCompleted: true, completedAt: '2026-11-15T09:00:00' }),
      task('next', { dueDate: '2026-12-05' }),
    ];
    const cycles = [{ id: 'cy', clientId: 'c1', clientName: 'Acme', periodStart: '2026-11-01', periodEnd: '2026-11-30', status: 'Published' } as ServiceCycle];
    const deliverables = [
      { id: 'd1', clientId: 'c1', clientName: 'Acme', cycleId: 'cy', title: 'Posters', status: 'Delivered', deliveredAt: '2026-11-25T09:00:00' },
      { id: 'd2', clientId: 'c1', clientName: 'Acme', cycleId: 'cy', title: 'Reel', status: 'In Progress' },
    ] as Deliverable[];
    const report = buildClientMonthReport({ id: 'c1', clientName: 'Acme' }, '2026-11', tasks, deliverables, cycles);
    expect(report.completed.map(item => item.id)).toEqual(['on-time', 'late']);
    expect(report.onTime).toEqual({ measured: 2, onTime: 1 });
    expect([report.approvals, report.changesRequested]).toEqual([1, 1]);
    expect(report.rating).toEqual({ average: 4, count: 2 });
    expect(report.deliverables.planned).toBe(2);
    expect(report.deliverables.delivered.map(item => item.id)).toEqual(['d1']);
    expect(report.comingUp.map(item => item.id)).toEqual(['next']);
  });

  it('measures this month\'s plan and lists late items from an earlier month apart', () => {
    const cycles = [{ id: 'nov', clientId: 'c1', periodStart: '2026-11-01', periodEnd: '2026-11-30', status: 'Published' }, { id: 'dec', clientId: 'c1', periodStart: '2026-12-01', periodEnd: '2026-12-31', status: 'Published' }] as ServiceCycle[];
    const item = (id: string, cycleId: string, status: string, deliveredAt?: string) => ({ id, clientId: 'c1', clientName: 'Acme', cycleId, title: id, status, deliveredAt }) as Deliverable;
    const report = buildClientMonthReport({ id: 'c1', clientName: 'Acme' }, '2026-12', [], [
      item('a', 'dec', 'Delivered', '2026-12-10T04:00:00Z'), item('b', 'dec', 'Ready'),
      item('n1', 'nov', 'Delivered', '2026-12-02T04:00:00Z'), item('n2', 'nov', 'Delivered', '2026-12-02T04:00:00Z'),
    ], cycles);
    expect([report.deliverables.deliveredFromPlan, report.deliverables.planned]).toEqual([1, 2]);
    expect(report.deliverables.earlier.map(entry => entry.id)).toEqual(['n1', 'n2']);
    expect(report.deliverables.otherDates).toEqual([]);
    // November counts its two items as delivered, so its report lists them as well.
    const november = buildClientMonthReport({ id: 'c1', clientName: 'Acme' }, '2026-11', [], [
      item('n1', 'nov', 'Delivered', '2026-12-02T04:00:00Z'), item('n2', 'nov', 'Delivered'),
    ], cycles);
    expect(november.deliverables.deliveredFromPlan).toBe(2);
    expect(november.deliverables.otherDates.map(entry => entry.id)).toEqual(['n1', 'n2']);
  });

  it('judges on time by the day the work was handed in, like the agency reports', () => {
    const report = buildClientMonthReport({ id: 'c1', clientName: 'Acme' }, '2026-12', [
      task('t', { status: 'Completed', isCompleted: true, dueDate: '2026-12-10', completedAt: '2026-12-12T04:00:00Z', workState: { handedInAt: '2026-12-09T04:00:00Z' } as Task['workState'] }),
    ], [], []);
    expect(report.onTime).toEqual({ measured: 1, onTime: 1 });
  });

  it('lists each finished item once, not its steps', () => {
    const cycles = [{ id: 'dec', clientId: 'c1', periodStart: '2026-12-01', periodEnd: '2026-12-31', status: 'Published' }] as ServiceCycle[];
    const done = { status: 'Completed', isCompleted: true, clientApprovalStatus: 'Approved' } as Partial<Task>;
    const report = buildClientMonthReport({ id: 'c1', clientName: 'Acme' }, '2026-12', [
      task('script', { ...done, deliverableId: 'reel', completedAt: '2026-12-04T04:00:00Z' }), task('post', { ...done, deliverableId: 'reel', completedAt: '2026-12-08T04:00:00Z' }),
      task('draft', { ...done, deliverableId: 'poster', completedAt: '2026-12-05T04:00:00Z' }), task('print', { deliverableId: 'poster', dueDate: '2026-12-28' }), task('proof', { deliverableId: 'poster', dueDate: '2026-12-26' }),
      task('single', { ...done, completedAt: '2026-12-06T04:00:00Z' }),
    ], [
      { id: 'reel', clientId: 'c1', clientName: 'Acme', cycleId: 'dec', title: 'Launch reel', status: 'Ready' },
      { id: 'poster', clientId: 'c1', clientName: 'Acme', cycleId: 'dec', title: 'Poster', status: 'In Progress' },
    ] as Deliverable[], cycles, new Date(2026, 11, 20, 12));
    expect(report.finished.map(item => item.title)).toEqual(['single', 'Launch reel']);
    expect(report.comingUp.map(item => [item.title, item.dueDate])).toEqual([['Poster', '2026-12-28']]);
  });

  it('falls back to this month for a bad month value', () => {
    expect(parseReportMonth('2026-13', new Date(2026, 11, 7))).toBe('2026-12');
    expect(parseReportMonth('2026-02')).toBe('2026-02');
  });

  it('uses the server\'s on-time answer when the hand-in time is not sent', () => {
    // Approved late but handed in on time: a client only gets the answer.
    const seen = { status: 'Completed', isCompleted: true, dueDate: '2026-12-10', completedAt: '2026-12-12T04:00:00Z' } as Partial<Task>;
    const report = buildClientMonthReport({ id: 'c1', clientName: 'Acme' }, '2026-12', [
      task('yes', { ...seen, finishedOnTime: true }), task('no', { ...seen, finishedOnTime: false }),
    ], [], []);
    expect(report.onTime).toEqual({ measured: 2, onTime: 1 });
  });
});

describe('months a client may open', () => {
  const now = new Date('2026-12-24T04:00:00Z');
  const cycle = (periodStart: string, status: string, clientId = 'c1') => ({ id: `${clientId}-${periodStart}-${status}`, clientId, clientName: clientId === 'c1' ? 'Acme' : 'Beta', periodStart, status }) as ServiceCycle;
  const months = (...cycles: ServiceCycle[]) => getClosedReportMonths({ id: 'c1', clientName: 'Acme' }, cycles, now);

  it('lists closed months, newest first', () => {
    expect(months(cycle('2026-10-01', 'Completed'), cycle('2026-11-01', 'Completed'))).toEqual(['2026-11', '2026-10']);
  });
  it('leaves out open, current and other companies\' months', () => {
    expect(months(cycle('2026-11-01', 'Published'), cycle('2026-12-01', 'Completed'), cycle('2026-10-01', 'Completed', 'c2'))).toEqual([]);
  });
  it('waits until every plan month that starts in it is closed, ignoring drafts', () => {
    expect(months(cycle('2026-11-01', 'Completed'), cycle('2026-11-15', 'Published'))).toEqual([]);
    expect(months(cycle('2026-11-01', 'Completed'), cycle('2026-11-15', 'Cancelled'), cycle('2026-11-20', 'Draft'))).toEqual(['2026-11']);
  });
});
