/** The page a path opens. Pages that share a layout while loading still differ here. */
export type PageKind =
  | 'home' | 'tasks' | 'manage' | 'calendar' | 'clients' | 'client' | 'clientReport' | 'projects'
  | 'reports' | 'approvals' | 'notifications' | 'settings' | 'help';

const TOP_LEVEL = new Set<string>([
  'tasks', 'manage', 'calendar', 'clients', 'projects', 'reports', 'approvals', 'notifications', 'settings', 'help',
]);

export const getPageKind = (pathname: string): PageKind => {
  const [first, second, third] = pathname.split('/').filter(Boolean);
  if (first === 'clients' && second) return third === 'report' ? 'clientReport' : 'client';
  return first && TOP_LEVEL.has(first) ? first as PageKind : 'home';
};
