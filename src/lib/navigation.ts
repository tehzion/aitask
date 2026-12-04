import {
  BarChart3,
  Bell,
  CalendarDays,
  CheckSquare,
  FolderKanban,
  HelpCircle,
  KanbanSquare,
  LayoutDashboard,
  ListChecks,
  PackageCheck,
  Settings,
  UserPlus,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { CustomRole, User } from '../types';
import { canAccessPath, getVisibleNavigation, isBossKoo, isDepartmentScopedUser, isPortfolioHomeUser } from './access';

export type NavigationItem = {
  path: string;
  label: string;
  icon: LucideIcon;
};

export type NavigationSections = {
  primary: NavigationItem[];
  secondary: NavigationItem[];
  footer: NavigationItem[];
  mobilePrimary?: NavigationItem[];
};

export const getDeliveryWorkspaceLabel = (user: User | null | undefined) => (
  user?.role === 'Client' ? 'Deliveries' : 'Delivery tracker'
);

const routeIsVisible = (
  user: User | null | undefined,
  rolePermissions: CustomRole[],
  path: string,
) => path === '/notifications' || path === '/help' || path.startsWith('/clients/') || canAccessPath(user, path, rolePermissions);

const filterVisible = (
  user: User | null | undefined,
  rolePermissions: CustomRole[],
  items: NavigationItem[],
) => items.filter(item => routeIsVisible(user, rolePermissions, item.path));

const staffPrimary: NavigationItem[] = [
  { path: '/', label: 'My work', icon: LayoutDashboard },
  { path: '/calendar', label: 'Schedule', icon: CalendarDays },
  { path: '/notifications', label: 'Inbox', icon: Bell },
];

const staffSecondary: NavigationItem[] = [
  { path: '/tasks', label: 'All work', icon: CheckSquare },
  { path: '/clients', label: 'Delivery tracker', icon: ListChecks },
  { path: '/projects', label: 'Companies', icon: FolderKanban },
  { path: '/reports', label: 'Reports', icon: BarChart3 },
  { path: '/settings', label: 'Settings', icon: Settings },
];

const staffMobilePrimary: NavigationItem[] = [
  staffPrimary[0],
  staffSecondary[1],
  staffPrimary[1],
  staffPrimary[2],
];

const clientPrimary: NavigationItem[] = [
  { path: '/', label: 'Home', icon: LayoutDashboard },
  { path: '/clients', label: 'Deliveries', icon: PackageCheck },
  { path: '/notifications', label: 'Inbox', icon: Bell },
];

const createClientSecondary = (clientProfilePath?: string): NavigationItem[] => [
  { path: '/calendar', label: 'Schedule', icon: CalendarDays },
  ...(clientProfilePath ? [{ path: clientProfilePath, label: 'Services', icon: PackageCheck }] : []),
  { path: '/reports', label: 'Reports', icon: BarChart3 },
  { path: '/settings', label: 'Settings', icon: Settings },
];

const generalMobilePrimary: NavigationItem[] = [
  { path: '/', label: 'Dashboard', icon: LayoutDashboard },
  { path: '/clients', label: 'Delivery tracker', icon: ListChecks },
  { path: '/calendar', label: 'Calendar', icon: CalendarDays },
  { path: '/notifications', label: 'Inbox', icon: Bell },
];

const navIcons = {
  Dashboard: LayoutDashboard,
  'Manage work': KanbanSquare,
  Calendar: CalendarDays,
  'Delivery tracker': ListChecks,
  Companies: FolderKanban,
  Reports: BarChart3,
  Approvals: UserPlus,
} as const;

export const getNavigationSections = (
  user: User | null | undefined,
  rolePermissions: CustomRole[] = [],
  clientProfilePath?: string,
): NavigationSections => {
  const isStaff = user?.role === 'Staff' || user?.role === 'HOD';
  const isClient = user?.role === 'Client';

  if (isStaff) {
    // Any department-scoped role (HOD or a department-lead custom role) oversees
    // a department, so its primary destinations are labelled for oversight
    // instead of the plain Staff "My work" / "All work" wording. This matches
    // the My work / All work page headers, which key off isDepartmentScopedUser.
    const forHod = (items: NavigationItem[]) => (
      isDepartmentScopedUser(user, rolePermissions)
        ? items.map(item => item.path === '/'
          ? { ...item, label: 'Department work' }
          : item.path === '/tasks'
            ? { ...item, label: 'Department tasks' }
            : item)
        : items
    );
    // A department lead lives in the department task list every day, so it sits
    // in the main menu instead of the collapsed "More" group.
    const departmentLead = isDepartmentScopedUser(user, rolePermissions);
    const tasksItem = staffSecondary.find(item => item.path === '/tasks');
    const manageItem: NavigationItem = { path: '/manage', label: 'Manage work', icon: KanbanSquare };
    const primaryItems = tasksItem
      ? [staffPrimary[0], tasksItem, ...(departmentLead ? [manageItem] : []), ...staffPrimary.slice(1)]
      : staffPrimary;
    const secondaryItems = staffSecondary.filter(item => item.path !== '/tasks');
    return {
      primary: filterVisible(user, rolePermissions, forHod(primaryItems)),
      secondary: filterVisible(user, rolePermissions, forHod(secondaryItems)),
      footer: filterVisible(user, rolePermissions, [{ path: '/help', label: 'Help', icon: HelpCircle }]),
      // On a phone a department lead needs the task list one tap away, and the
      // long "Department work" label would be cut off in the bottom bar.
      mobilePrimary: filterVisible(user, rolePermissions, departmentLead && tasksItem
        ? [{ ...staffPrimary[0], label: 'Work' }, { ...tasksItem, label: 'Tasks' }, staffPrimary[1], staffPrimary[2]]
        : forHod(staffMobilePrimary)),
    };
  }

  if (isClient) {
    return {
      primary: filterVisible(user, rolePermissions, clientPrimary),
      secondary: filterVisible(user, rolePermissions, createClientSecondary(clientProfilePath)),
      footer: filterVisible(user, rolePermissions, [{ path: '/help', label: 'Help', icon: HelpCircle }]),
    };
  }

  const generalPrimary = getVisibleNavigation(user, rolePermissions).map(item => ({
    ...item,
    icon: navIcons[item.label as keyof typeof navIcons],
    // A Project Manager only manages project members there, never access requests.
    ...(item.path === '/approvals' && user?.role === 'Project Manager' && !isBossKoo(user) ? { label: 'Team members' } : {}),
  }));
  return {
    // The management workspace is Boss Koo's; a Project Manager gets the same
    // page as their portfolio list instead of the workspace-wide management view.
    primary: isBossKoo(user)
      // Boss Koo's day starts at the dashboard, then Manage work; the plain list is "All tasks".
      ? [
        ...generalPrimary.filter(item => item.path === '/' || item.path === '/manage'),
        { path: '/tasks', label: 'All tasks', icon: CheckSquare },
        ...generalPrimary.filter(item => item.path !== '/' && item.path !== '/manage'),
      ]
      : isPortfolioHomeUser(user)
        // Manage work is the PM home; it replaced the Portfolio landing page
        // (owner decision, 19 Nov 2026) and the Portfolio list stays next to it.
        ? [
          { path: '/manage', label: 'Manage work', icon: KanbanSquare },
          { path: '/tasks', label: 'Portfolio', icon: CheckSquare },
          ...generalPrimary.filter(item => item.path !== '/' && item.path !== '/manage'),
        ]
        : generalPrimary,
    secondary: [],
    footer: filterVisible(user, rolePermissions, [
      { path: '/settings', label: 'Settings', icon: Settings },
      { path: '/help', label: 'Help', icon: HelpCircle },
    ]),
  };
};

export const getMobileNavigation = (
  user: User | null | undefined,
  rolePermissions: CustomRole[] = [],
  clientProfilePath?: string,
) => {
  const sections = getNavigationSections(user, rolePermissions, clientProfilePath);
  const items = user?.role === 'Staff' || user?.role === 'HOD' || user?.role === 'Client'
    ? sections.mobilePrimary || sections.primary
    : filterVisible(user, rolePermissions, isPortfolioHomeUser(user)
      ? generalMobilePrimary.map(item => item.path === '/' ? { path: '/manage', label: 'Manage work', icon: KanbanSquare } : item)
      // Boss Koo keeps the dashboard and swaps Calendar (still under More) for Manage work.
      : isBossKoo(user)
        ? [generalMobilePrimary[0], { path: '/manage', label: 'Manage work', icon: KanbanSquare }, generalMobilePrimary[1], generalMobilePrimary[3]]
        : generalMobilePrimary);
  // The bottom bar has no room for "Delivery tracker" at 320px.
  return items.map(item => item.label === 'Delivery tracker' ? { ...item, label: 'Deliveries' } : item);
};

// Pages that open a task in the job list (for example the calendar) pass their
// own address as location state, so closing the task goes back there instead of
// leaving the person on the full job list. Only same-app paths are accepted.
export type TaskReturnState = { returnTo?: string };

export const taskReturnState = (pathname: string, search = ''): TaskReturnState => ({
  returnTo: `${pathname}${search}`,
});

export const readTaskReturnTo = (state: unknown): string | null => {
  const value = (state as TaskReturnState | null | undefined)?.returnTo;
  if (typeof value !== 'string') return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  if (value === '/tasks' || value.startsWith('/tasks?') || value.startsWith('/tasks/')) return null;
  return value;
};
