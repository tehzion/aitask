import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDLE_SIGN_OUT_MS, clearIdleSignOutNotice, hasIdleSignOutNotice, isIdleExpired, markIdleSignOutNotice, readLastActivity, recordActivity, resetIdleSignOutForTests } from './idleSignOut';

const memoryStorage = () => {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
};

describe('signing out after a long time without activity', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { localStorage: memoryStorage(), sessionStorage: memoryStorage() });
    resetIdleSignOutForTests();
  });

  it('expires after 8 hours, not before', () => {
    expect(IDLE_SIGN_OUT_MS).toBe(8 * 60 * 60 * 1000);
    expect(isIdleExpired(0 + 1, IDLE_SIGN_OUT_MS)).toBe(false);
    expect(isIdleExpired(1, IDLE_SIGN_OUT_MS + 1)).toBe(true);
  });

  it('counts no recorded activity as active', () => {
    expect(isIdleExpired(null, Date.now())).toBe(false);
  });

  it('records activity at most once a minute unless forced', () => {
    recordActivity(1_000_000, true);
    recordActivity(1_030_000);
    expect(readLastActivity()).toBe(1_000_000);
    recordActivity(1_061_000);
    expect(readLastActivity()).toBe(1_061_000);
  });

  it('keeps the sign-in notice until the page clears it', () => {
    expect(hasIdleSignOutNotice()).toBe(false);
    markIdleSignOutNotice();
    expect(hasIdleSignOutNotice()).toBe(true);
    expect(hasIdleSignOutNotice()).toBe(true);
    clearIdleSignOutNotice();
    expect(hasIdleSignOutNotice()).toBe(false);
  });
});
