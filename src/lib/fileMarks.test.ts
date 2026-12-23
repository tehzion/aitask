import { describe, expect, it } from 'vitest';
import { appendFileMark, formatFileMark, formatMarkTime, parseFileMarks } from './fileMarks';

describe('file marks', () => {
  it('writes a readable line and reads it back', () => {
    const spot = formatFileMark('menu.png', { kind: 'spot', x: 41.6, y: 63.2, note: ' Bigger\nprice ' });
    expect(spot).toBe('[menu.png @ 42%,63%] Bigger price');
    const time = formatFileMark('promo.mp4', { kind: 'time', seconds: 72.9, note: 'Cut this' });
    expect(time).toBe('[promo.mp4 @ 1:12] Cut this');
    expect(parseFileMarks('menu.png', [spot, time])).toEqual([{ kind: 'spot', x: 42, y: 63, note: 'Bigger price' }]);
    expect(parseFileMarks('promo.mp4', [spot, time])).toEqual([{ kind: 'time', seconds: 72, note: 'Cut this' }]);
  });
  it('finds marks inside a revision comment and across several lines', () => {
    const text = 'Revision requested: [a.png @ 1%,2%] One\nText: general note\n[a.png @ 100%,0%] Two';
    expect(parseFileMarks('a.png', [undefined, text]).map(mark => mark.note)).toEqual(['One', 'Two']);
  });
  it('keeps file names with brackets working and ignores impossible places', () => {
    const line = formatFileMark('menu [v2].png', { kind: 'spot', x: -5, y: 140, note: 'Edge' });
    expect(line).toBe('[menu (v2).png @ 0%,100%] Edge');
    expect(parseFileMarks('menu [v2].png', [line])).toHaveLength(1);
    expect(parseFileMarks('a.png', ['[a.png @ 142%,3%] no', '[b.png @ 1%,1%] other'])).toEqual([]);
  });
  it('adds a mark below existing text', () => {
    expect(appendFileMark('', 'x')).toBe('x');
    expect(appendFileMark('Colours: \n', 'x')).toBe('Colours:\nx');
    expect(formatMarkTime(605)).toBe('10:05');
  });
});
