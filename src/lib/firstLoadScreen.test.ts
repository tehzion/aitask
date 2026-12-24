/// <reference types="node" />
import '../test/chinese';
// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../test/chinese';
import { translateUiText } from './i18n';
import './pageCopy';
import { formatMessage } from './messages';
import { getPageKind } from './pageKind';

const html = readFileSync('index.html', 'utf8');

/** Just enough of a page for bootScreen.ts: the screen itself and #root. */
const makePage = () => {
  const attributes = new Map([['aria-busy', 'true']]);
  const boot = {
    dataset: {} as Record<string, string | undefined>,
    isConnected: true,
    remove() { this.isConnected = false; },
  };
  const root = {
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
  };
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', {
    getElementById: (id: string) => (id === 'boot' ? boot : root),
    body: { prepend: () => { boot.isConnected = true; } },
  });
  return { boot, isBusy: () => attributes.has('aria-busy') };
};

/** Lets the update that is running now finish. */
const realSetTimeout = globalThis.setTimeout;
const updateDone = () => new Promise<void>(resolve => { realSetTimeout(resolve, 20); });

describe('first-load screen', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.resetModules(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('stays up while one step of the load hands over to the next', async () => {
    const { boot, isBusy } = makePage();
    const { holdBootScreen } = await import('./bootScreen');
    const releaseCode = holdBootScreen();
    vi.advanceTimersByTime(5_000);
    releaseCode();
    const releaseWorkspace = holdBootScreen();
    await updateDone();
    vi.advanceTimersByTime(5_000);
    expect(boot.dataset.leaving).toBeUndefined();
    expect(boot.isConnected && isBusy()).toBe(true);

    releaseWorkspace();
    // With the clock standing still, it must still let go of the page.
    await updateDone();
    expect(boot.dataset.leaving).toBe('');
    expect(isBusy()).toBe(false);
    vi.advanceTimersByTime(200);
    expect(boot.isConnected).toBe(false);
  });

  it('does not flash back for a short wait, and returns for a long one', async () => {
    const { boot } = makePage();
    const { holdBootScreen, settleBootScreen } = await import('./bootScreen');
    settleBootScreen();
    await updateDone();
    vi.advanceTimersByTime(500);
    expect(boot.isConnected).toBe(false);

    const releaseShort = holdBootScreen();
    vi.advanceTimersByTime(150);
    releaseShort();
    await updateDone();
    vi.advanceTimersByTime(1_000);
    expect(boot.isConnected).toBe(false);

    const releaseLong = holdBootScreen();
    vi.advanceTimersByTime(250);
    expect(boot.isConnected).toBe(true);
    expect(boot.dataset.leaving).toBeUndefined();
    releaseLong();
    await updateDone();
    vi.advanceTimersByTime(500);
    expect(boot.isConnected).toBe(false);
  });

  it('says the same words as the app, in both languages', () => {
    const pairs = [...html.matchAll(/<span lang="en">([^<]+)<\/span><span lang="zh-CN">([^<]+)<\/span>/g)].map(match => [match[1], match[2]]);
    expect(pairs).toHaveLength(3);
    expect(pairs[0]).toEqual([formatMessage({ id: 'common.loading' }, 'en'), formatMessage({ id: 'common.loading' }, 'zh')]);
    for (const [en, zh] of pairs.slice(1)) expect(translateUiText(en, 'zh')).toBe(zh);
  });

  it('works without script, because the live site blocks inline code', () => {
    const screen = html.slice(html.indexOf('<div id="boot">'), html.indexOf('<div id="root"'));
    expect(screen).not.toMatch(/<script|\son\w+=/);
    expect(html).toContain('prefers-reduced-motion: reduce');
  });
});

describe('getPageKind', () => {
  it.each([
    ['/', 'home'], ['/tasks', 'tasks'], ['/clients', 'clients'], ['/clients/abc', 'client'],
    ['/clients/abc/report', 'clientReport'], ['/projects/', 'projects'], ['/something-else', 'home'],
  ])('%s opens %s', (path, kind) => expect(getPageKind(path)).toBe(kind));
});
