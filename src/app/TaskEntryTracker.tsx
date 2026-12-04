import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { recordTaskEntry } from '../lib/taskReturn';

// Remembers the page someone was on before opening a task, so closing the task
// can take them back there (see lib/taskReturn).
export default function TaskEntryTracker() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    recordTaskEntry(pathname, search);
  }, [pathname, search]);
  return null;
}
