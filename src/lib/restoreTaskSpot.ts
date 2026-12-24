import type { TaskSpot } from './taskReturn';

const GIVE_UP_AFTER_MS = 3_000;
const USER_MOVES = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

// A task opened from a sheet or dialog goes back to the top one, not to the page under it.
const openersOf = (main: HTMLElement, taskId: string) => Array.from((Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).pop() || main)
  .querySelectorAll<HTMLElement>('a[href*="taskId="], [data-opens-task]'))
  .filter(item => (item.dataset.opensTask || (item instanceof HTMLAnchorElement && new URL(item.href).searchParams.get('taskId'))) === taskId
    && item.getClientRects().length > 0);

const isInView = (item: HTMLElement) => {
  const box = item.getBoundingClientRect();
  return item.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
};

// A list with its own scrollbar starts again at its top, so bring the item back
// inside it before moving the page itself.
const bringIntoView = (item: HTMLElement, main: HTMLElement) => {
  for (let box = item.parentElement; box && box !== main && !isInView(item); box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
    const from = box.getBoundingClientRect();
    const at = item.getBoundingClientRect();
    box.scrollTop += at.top - from.top - (box.clientHeight - at.height) / 2;
  }
  if (!isInView(item)) item.scrollIntoView({ block: 'center' });
};

/**
 * Puts the page back where it was when a task was opened from it, with the
 * keyboard on the link or button that opened it. The page may still be drawing, so this tries
 * for a moment and stops as soon as the person scrolls, clicks or types.
 * Returns a function that stops it.
 */
export const restoreTaskSpot = (main: HTMLElement, spot: TaskSpot): (() => void) => {
  const giveUpAt = Date.now() + GIVE_UP_AFTER_MS;
  let frame = 0;
  const stop = () => {
    window.cancelAnimationFrame(frame);
    USER_MOVES.forEach(event => window.removeEventListener(event, stop, true));
  };
  const place = () => {
    main.scrollTop = spot.scrollTop;
    const reached = Math.abs(main.scrollTop - spot.scrollTop) <= 2;
    const openers = openersOf(main, spot.taskId);
    const opener = openers.find(isInView) || openers[0];
    const waiting = Date.now() < giveUpAt;
    if (waiting && (!reached || !opener)) { frame = window.requestAnimationFrame(place); return; }
    if (opener) {
      bringIntoView(opener, main);
      opener.focus({ preventScroll: true });
    }
    stop();
  };
  USER_MOVES.forEach(event => window.addEventListener(event, stop, { capture: true, passive: true }));
  place();
  return stop;
};
