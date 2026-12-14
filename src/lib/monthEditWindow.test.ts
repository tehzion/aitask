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

  it('lets a super admin change a locked month, and never locks a month without an end date', () => {
    expect(isMonthEditLocked({ periodEnd: '2026-01-31' }, '2026-12-08', { isSuperAdmin: true })).toBe(false);
    expect(isMonthEditLocked({ periodEnd: '' }, '2026-12-08')).toBe(false);
  });
});
