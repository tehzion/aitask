import { lazyPatterns, type CopyPattern } from './inlineDate';
import { getChinese } from './localeRuntime';

export type AppLocale = 'en' | 'zh';

export const APP_LOCALE_STORAGE_KEY = 'aitask:locale';

const preserveWhitespace = (value: string, replacement: string) => {
  const leading = value.match(/^\s*/)?.[0] || '';
  const trailing = value.match(/\s*$/)?.[0] || '';
  return `${leading}${replacement}${trailing}`;
};

// Calendar labels use the browser's locale formatter without loading date-fns locales.
const shortMonth = new Intl.DateTimeFormat('en-US', { month: 'short' });
const longMonth = new Intl.DateTimeFormat('en-US', { month: 'long' });
const weekdays = {
  en: new Intl.DateTimeFormat('en-US', { weekday: 'long' }),
  zh: new Intl.DateTimeFormat('zh-CN', { weekday: 'long' }),
};
// `parseOptionalDate(...)!` call sites can still pass null for a blank or
// malformed date, so treat a missing value as invalid instead of throwing.
const isValidDate = (value: Date | null | undefined): value is Date => Boolean(value) && !Number.isNaN(value.getTime());
const calendarYear = (value: Date) => String(value.getFullYear()).padStart(4, '0');
const clockTime = (value: Date) => `${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`;

/** Formats structured dates without translating user-authored text. */
export const formatLocalizedDate = (value: Date, locale: AppLocale) => {
  if (!isValidDate(value)) return '';
  return locale === 'zh'
    ? `${calendarYear(value)}年${value.getMonth() + 1}月${value.getDate()}日`
    : `${value.getDate()} ${shortMonth.format(value)} ${calendarYear(value)}`;
};

/** A YYYY-MM-DD period ("1 Nov 2026 – 30 Nov 2026"), formatted like every other date in the app. */
export const formatLocalizedDateRange = (start: string | undefined, end: string | undefined, locale: AppLocale) => {
  const toDate = (value?: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
    return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : undefined;
  };
  const from = toDate(start);
  const to = toDate(end);
  return [from && formatLocalizedDate(from, locale), to && formatLocalizedDate(to, locale)].filter(Boolean).join(' – ');
};

/** Formats role-workspace headers with the selected locale. */
export const formatLocalizedWeekdayDate = (value: Date, locale: AppLocale, includeYear = false) => {
  if (!isValidDate(value)) return '';
  return locale === 'zh'
    ? `${includeYear ? `${calendarYear(value)}年` : ''}${value.getMonth() + 1}月${value.getDate()}日 ${weekdays.zh.format(value)}`
    : `${weekdays.en.format(value)}, ${value.getDate()} ${longMonth.format(value)}${includeYear ? ` ${calendarYear(value)}` : ''}`;
};

/** Formats a delivery/service period without relying on browser locale defaults. */
export const formatLocalizedMonth = (value: Date, locale: AppLocale) => {
  if (!isValidDate(value)) return '';
  return locale === 'zh' ? `${calendarYear(value)}年${value.getMonth() + 1}月` : `${longMonth.format(value)} ${calendarYear(value)}`;
};

export const formatLocalizedDateTime = (value: Date, locale: AppLocale) => {
  if (!isValidDate(value)) return '';
  return `${formatLocalizedDate(value, locale)}${locale === 'zh' ? ' ' : ', '}${clockTime(value)}`;
};

export const formatLocalizedSyncTime = (value: Date, locale: AppLocale, now = new Date()) => {
  if (!isValidDate(value)) return '';
  const sameDay = value.getFullYear() === now.getFullYear() && value.getMonth() === now.getMonth() && value.getDate() === now.getDate();
  return sameDay ? clockTime(value) : formatLocalizedDateTime(value, locale);
};

// Chinese copy registered by lazy pages. It wins over the shared dictionary.
const registeredCopy: Record<string, string> = {};

/** English until the Chinese dictionary has loaded; I18nProvider switches only once it has. */
export const translateUiText = (value: string, locale: AppLocale) => {
  if (locale !== 'zh' || !value) return value;
  const core = value.trim();
  const translated = registeredCopy[core] || getChinese()?.translateToChinese(core) || core;
  return translated === core ? value : preserveWhitespace(value, translated);
};

export const getInitialLocale = (): AppLocale => {
  if (typeof window === 'undefined') return 'en';
  try {
    const saved = window.localStorage.getItem(APP_LOCALE_STORAGE_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch {
    // Browser storage is optional; the browser locale remains a sensible fallback.
  }
  return window.navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
};
/** Sentences with a name, number or date in them; loaded with the pages like registerUiTranslations. */
export const registerUiPatterns = (patterns: CopyPattern[]) => { lazyPatterns.push(...patterns); };
export { translateInlineDate } from './inlineDate';
/** Register copy with the lazy route that owns it, keeping optional workflow text out of startup. */
export const registerUiTranslations = (copy: Record<string, string>) => { Object.assign(registeredCopy, copy); };
