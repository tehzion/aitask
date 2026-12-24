/**
 * The first-load screen is plain HTML in index.html, so it shows before any
 * code arrives. One element stays up from the first paint until the first page
 * is ready: nothing is redrawn on the way, so there is no flash between steps.
 */
const FADE_MS = 160;
/** A wait shorter than this should not bring the screen back. */
const SHOW_AGAIN_AFTER_MS = 200;

const boot = typeof document === 'undefined' ? null : document.getElementById('boot');
let holds = 0;
let timer = 0;
let latest = 0;

/** Runs right after the current update. A timer could be paused or slowed, leaving the screen over the page. */
const afterThisUpdate = (run: () => void) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); run(); };
  port2.postMessage(null);
};

const setBusy = (busy: boolean) => {
  const root = document.getElementById('root');
  if (busy) root?.setAttribute('aria-busy', 'true');
  else root?.removeAttribute('aria-busy');
};

const show = () => {
  if (!boot) return;
  delete boot.dataset.leaving;
  if (!boot.isConnected) document.body.prepend(boot);
  setBusy(true);
};

const leave = () => {
  if (!boot) return;
  boot.dataset.leaving = '';
  setBusy(false);
  // Removed rather than hidden, so nothing can find or focus it afterwards.
  timer = window.setTimeout(() => boot.remove(), FADE_MS);
};

/** Take the screen away unless something is still waiting behind it. */
export const settleBootScreen = () => {
  if (!boot) return;
  window.clearTimeout(timer);
  latest += 1;
  const turn = latest;
  const showing = boot.isConnected && boot.dataset.leaving === undefined;
  if (holds > 0) {
    if (!showing) timer = window.setTimeout(show, SHOW_AGAIN_AFTER_MS);
  } else if (boot.isConnected) {
    // The next step of the same load may take hold in this very update.
    afterThisUpdate(() => { if (turn === latest) leave(); });
  }
};

/** Keep the screen up until the returned function is called. */
export const holdBootScreen = () => {
  holds += 1;
  settleBootScreen();
  return () => {
    holds -= 1;
    settleBootScreen();
  };
};
