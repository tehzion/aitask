/** The small part of Chinese text the pages need before the full dictionary has loaded. */
const MONTH_ABBREVIATIONS: Array<[RegExp, string]> = [
  [/\bJan\b/g, '1月'],
  [/\bFeb\b/g, '2月'],
  [/\bMar\b/g, '3月'],
  [/\bApr\b/g, '4月'],
  [/\bMay\b/g, '5月'],
  [/\bJun\b/g, '6月'],
  [/\bJul\b/g, '7月'],
  [/\bAug\b/g, '8月'],
  [/\bSep\b/g, '9月'],
  [/\bOct\b/g, '10月'],
  [/\bNov\b/g, '11月'],
  [/\bDec\b/g, '12月'],
];

export const translateInlineDate = (value: string) => {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (iso) return `${iso[1]}年${Number(iso[2])}月${Number(iso[3])}日`;
  const match = /^(\d{1,2})\s+([A-Z][a-z]{2})\s+(\d{4})$/.exec(value.trim());
  if (match) {
    const [, day, monthName, year] = match;
    const month = MONTH_ABBREVIATIONS.find(([pattern]) => {
      pattern.lastIndex = 0;
      return pattern.test(monthName);
    })?.[1];
    if (month) return `${year}年${month}${Number(day)}日`;
  }
  return value;
};

export type CopyPattern = [RegExp, (...matches: string[]) => string];
/** Sentence patterns added by lazy pages; the Chinese dictionary reads them last. */
export const lazyPatterns: CopyPattern[] = [];
