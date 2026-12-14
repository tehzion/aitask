import { describe, expect, it } from 'vitest';
import { isMonthEditLocked, monthEditDeadline } from './monthlyRecords';

describe('Plan History edit window', () => {
  it('keeps a month editable through the 7th day after it ends', () => {
    expect(monthEditDeadline('2026-11-30')).toBe('2026-12-07');
    expect(monthEditDeadline('2026-02-28')).toBe('2026-03-07');
    expect(isMonthEditLocked({ periodEnd: '2026-11-30' }, '2026-11-15')).toBe(false);
    expect(isMonthEditLocked({ periodEnd: '2026-11-30' }, '2026-12-07')).toBe(false);
    expect(isMonthEditLocked({ periodEnd: '2026-11-30' }, '2026-12-08')).toBe(true);
  });

  it('lets a Project Manager or super admin change a locked month, and never locks a month without an end date', () => {
    expect(isMonthEditLocked({ periodEnd: '2026-01-31' }, '2026-12-08', true)).toBe(false);
    expect(isMonthEditLocked({ periodEnd: '' }, '2026-12-08')).toBe(false);
  });
});

describe('who can edit past months', () => {
  it('is a Project Manager or super admin, not an HOD or Staff', async () => {
    const { canEditPastMonths } = await import('./access');
    expect(canEditPastMonths({ id: 'p', name: 'PM', role: 'Project Manager', department: 'Management', departments: ['Management'] })).toBe(true);
    expect(canEditPastMonths({ id: 'a', name: 'Boss', role: 'Staff', department: 'Management', departments: ['Management'], isSuperAdmin: true })).toBe(true);
    expect(canEditPastMonths({ id: 'h', name: 'HOD', role: 'HOD', department: 'Video Editor', departments: ['Video Editor'] })).toBe(false);
    expect(canEditPastMonths({ id: 's', name: 'Staff', role: 'Staff', department: 'Video Editor', departments: ['Video Editor'] })).toBe(false);
  });
});
