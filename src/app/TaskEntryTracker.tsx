import { useEffect } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { recordTaskEntry } from '../lib/taskReturn';

// Remembers the page someone was on before opening a task, so closing the task
// can take them back there (see lib/taskReturn).
export default function TaskEntryTracker() {
  const { pathname, search } = useLocation();
  const navigationType = useNavigationType();
  useEffect(() => {
    recordTaskEntry(pathname, search, navigationType === 'REPLACE');
  }, [pathname, search, navigationType]);
  return null;
}
