import { describe, expect, it } from 'vitest';
import { isIgnorableError, scrubErrorText } from './errorReporting';

describe('error reports', () => {
  it('remove email addresses and tokens', () => {
    const text = scrubErrorText('Failed for jane.doe@example.com with eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl and key abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH', 500);
    expect(text).toBe('Failed for [email] with [token] and key [token]');
  });

  it('are cut to the given length', () => {
    expect(scrubErrorText('x'.repeat(20), 5)).toBe('xxxxx');
  });

  it('skip noise: chunk reloads, aborted requests, extensions and empty messages', () => {
    expect(isIgnorableError('Failed to fetch dynamically imported module: /assets/a.js')).toBe(true);
    expect(isIgnorableError('AbortError: The operation was aborted')).toBe(true);
    expect(isIgnorableError('ResizeObserver loop completed with undelivered notifications.')).toBe(true);
    expect(isIgnorableError('boom', 'at x (chrome-extension://abc/inject.js:1:1)')).toBe(true);
    expect(isIgnorableError('  ')).toBe(true);
    expect(isIgnorableError("Cannot read properties of undefined (reading 'id')", 'at ClientWorkspace')).toBe(false);
  });
});
