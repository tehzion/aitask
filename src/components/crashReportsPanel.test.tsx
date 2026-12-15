import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from './I18nProvider';
import CrashReportsPanel, { CRASH_REPORTS_ANCHOR } from './CrashReportsPanel';

const stubWindow = (hash: string, language = 'en') => vi.stubGlobal('window', {
  localStorage: { getItem: () => language, setItem: () => undefined, removeItem: () => undefined },
  location: { hostname: 'localhost', hash },
  navigator: { language: 'en-GB' },
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('CrashReportsPanel', () => {
  it('is closed by default and has the anchor a notification links to', () => {
    stubWindow('');
    const html = renderToStaticMarkup(<I18nProvider><CrashReportsPanel /></I18nProvider>);
    expect(html).toContain(`id="${CRASH_REPORTS_ANCHOR}"`);
    expect(html).toContain('Crash reports');
    expect(html).not.toMatch(/<details[^>]*open=""/);
  });

  it('opens when the page is reached from the crash alert', () => {
    stubWindow('#crash-reports');
    const html = renderToStaticMarkup(<I18nProvider><CrashReportsPanel /></I18nProvider>);
    expect(html).toMatch(/<details[^>]*open=""/);
  });

  it('explains that local workspaces record no crash reports', () => {
    stubWindow('#crash-reports');
    const html = renderToStaticMarkup(<I18nProvider><CrashReportsPanel /></I18nProvider>);
    expect(html).toContain('Crash reports are only recorded for secure hosted accounts.');
  });
});
