import { useEffect, useState } from 'react';

export const SLOW_WAIT_MS = 8_000;

/** True once `waiting` has lasted long enough to deserve a word about it. */
export const useSlowWait = (waiting: boolean, delay = SLOW_WAIT_MS) => {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = window.setTimeout(() => setSlow(true), delay);
    return () => { window.clearTimeout(timer); setSlow(false); };
  }, [delay, waiting]);
  return waiting && slow;
};
