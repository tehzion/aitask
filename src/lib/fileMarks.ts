/**
 * A mark points at one place in a shared file: a spot on an image, or a moment
 * in a video. It is written as a readable line inside an ordinary comment or
 * review note, so nothing about how feedback is saved or who may read it changes:
 *
 *   [menu.png @ 42%,63%] Make the price bigger
 *   [promo.mp4 @ 0:12] Cut this scene
 */
export type FileMark = { note: string } & ({ kind: 'spot'; x: number; y: number } | { kind: 'time'; seconds: number });

const MARK = /\[([^[\]\n]{1,240}) @ (?:(\d{1,3})%,(\d{1,3})%|(\d{1,3}):([0-5]\d))\][ \t]*([^\n]*)/g;

// Square brackets close the reference, so a file name cannot contain them.
const markFileName = (fileName: string) => fileName.replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, ' ').trim().slice(0, 240);

const percent = (value: number) => Math.round(Math.min(100, Math.max(0, value)));

export const formatMarkTime = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

export const formatFileMark = (fileName: string, mark: FileMark) => {
  const place = mark.kind === 'spot' ? `${percent(mark.x)}%,${percent(mark.y)}%` : formatMarkTime(mark.seconds);
  return `[${markFileName(fileName)} @ ${place}] ${mark.note.replace(/\s+/g, ' ').trim()}`;
};

/** Every mark on this file in the given notes, in the order they were written. */
export const parseFileMarks = (fileName: string, texts: readonly (string | undefined)[]): FileMark[] => {
  const name = markFileName(fileName);
  return texts.flatMap(text => [...(text || '').matchAll(MARK)]
    .filter(match => match[1] === name)
    .flatMap((match): FileMark[] => {
      const note = match[6].trim();
      if (match[2] === undefined) return [{ kind: 'time', seconds: Number(match[4]) * 60 + Number(match[5]), note }];
      const x = Number(match[2]);
      const y = Number(match[3]);
      return x <= 100 && y <= 100 ? [{ kind: 'spot', x, y, note }] : [];
    }));
};

/** Adds a mark on its own line below whatever is already written. */
export const appendFileMark = (current: string, line: string) => (current.trim() ? `${current.trimEnd()}\n${line}` : line);
