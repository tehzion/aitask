import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { useLocation } from 'react-router-dom';
import { isReturningTo } from '../lib/taskReturn';
import { onWorkspaceSessionInvalidated } from '../lib/workspaceSession';

const remembered = new Map<string, unknown>();
onWorkspaceSessionInvalidated(() => remembered.clear());

/**
 * `useState` for what someone opened or chose on a page (a tab, a person, an
 * unfolded list). It comes back when they return from a task opened there, and
 * starts fresh on any other visit. Kept in memory only, until sign-out.
 */
export const usePageMemory = <T,>(name: string, initial: T): [T, Dispatch<SetStateAction<T>>] => {
  const { pathname, search } = useLocation();
  const path = `${pathname}${search}`;
  const key = `${path} ${name}`;
  const [value, setValue] = useState<T>(() => (isReturningTo(path) && remembered.has(key) ? remembered.get(key) as T : initial));
  useEffect(() => { remembered.set(key, value); }, [key, value]);
  return [value, setValue];
};
