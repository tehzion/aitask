import { describe, expect, it } from 'vitest';
import type { CustomRole, User } from '../types';
import { canCreateManualTasks, canCreateTasksFromAnywhere, defaultRolePermissions, getDefaultAccessiblePath } from './access';
import { getDeliveryWorkspaceLabel, getMobileNavigation, getNavigationSections, readTaskReturnTo, taskReturnState } from './navigation';

const internalUsers: User[] = [
  { id: 'boss', name: 'Boss Koo', role: 'Project Manager', departments: ['Management'], department: 'Management', isSuperAdmin: true },
  { id: 'pm', name: 'Project Manager', role: 'Project Manager', departments: ['Management'], department: 'Management' },
  { id: 'hod', name: 'HOD', role: 'HOD', departments: ['Designer'], department: 'Designer' },
  { id: 'staff', name: 'Staff', role: 'Staff', departments: ['Designer'], department: 'Designer' },
];

describe('delivery tracker navigation labels', () => {
  it('labels the Project Manager members page without implying access requests', () => {
    const [boss, pm] = internalUsers;
    expect(getNavigationSections(pm).primary.find(entry => entry.path === '/approvals')).toMatchObject({ label: 'Team members' });
    expect(getNavigationSections(boss).primary.find(entry => entry.path === '/approvals')).toMatchObject({ label: 'Approvals' });
  });

  it('uses Delivery tracker for every internal role while preserving the /clients route', () => {
    internalUsers.forEach(user => {
      const sections = getNavigationSections(user);
      const item = [...sections.primary, ...sections.secondary].find(entry => entry.path === '/clients');
      expect(item, user.role).toMatchObject({ label: 'Delivery tracker', path: '/clients' });
    });
  });

  it('uses the short Deliveries label in the internal mobile navigation', () => {
    internalUsers.slice(0, 2).forEach(user => {
      expect(getMobileNavigation(user).find(entry => entry.path === '/clients')).toMatchObject({
        label: 'Deliveries',
        path: '/clients',
      });
    });
    // Staff keep Deliveries in the bottom bar; an HOD swaps it for the department
    // task list (Deliveries stays one tap away under More).
    const staffUser = internalUsers.find(user => user.id === 'staff')!;
    expect(getMobileNavigation(staffUser).find(entry => entry.path === '/clients')).toMatchObject({
      label: 'Deliveries',
      path: '/clients',
    });
    const hodUser = internalUsers.find(user => user.id === 'hod')!;
    const hodMobile = getMobileNavigation(hodUser);
    expect(hodMobile.map(entry => entry.path)).toEqual(['/', '/tasks', '/calendar', '/notifications']);
    expect(hodMobile.map(entry => entry.label)).toEqual(['Work', 'Tasks', 'Schedule', 'Inbox']);
  });

  it('labels the HOD primary destinations for department oversight', () => {
    const hod = internalUsers.find(user => user.id === 'hod')!;
    const staff = internalUsers.find(user => user.id === 'staff')!;
    const hodSections = getNavigationSections(hod);
    expect(hodSections.primary.find(entry => entry.path === '/')).toMatchObject({ label: 'Department work' });
    expect([...hodSections.primary, ...hodSections.secondary].find(entry => entry.path === '/tasks')).toMatchObject({ label: 'Department tasks' });
    expect(hodSections.primary.find(entry => entry.path === '/tasks')).toMatchObject({ label: 'Department tasks' });
    expect(hodSections.secondary.find(entry => entry.path === '/tasks')).toBeUndefined();
    const staffSections = getNavigationSections(staff);
    expect(staffSections.primary.find(entry => entry.path === '/')).toMatchObject({ label: 'My work' });
    expect(staffSections.primary.find(entry => entry.path === '/tasks')).toMatchObject({ label: 'All work' });
    expect(staffSections.secondary.find(entry => entry.path === '/tasks')).toBeUndefined();
  });

  it('labels a department-scoped Staff lead for oversight like the page header', () => {
    const lead: User = { id: 'dept-lead', name: 'Department lead', role: 'Staff', departments: ['Designer'], department: 'Designer', customRoleId: 'dept-lead-role' };
    const role: CustomRole = {
      id: 'dept-lead-role', name: 'Department lead', baseRole: 'Staff', departmentScoped: true,
      permissions: { ...defaultRolePermissions.Staff, manageCreatedTasks: true }, createdAt: '', updatedAt: '',
    };
    const sections = getNavigationSections(lead, [role]);
    expect(sections.primary.find(entry => entry.path === '/')).toMatchObject({ label: 'Department work' });
    expect(sections.primary.find(entry => entry.path === '/tasks')).toMatchObject({ label: 'Department tasks' });
  });

  it('keeps the Client portal navigation label as Deliveries', () => {
    const client: User = { id: 'client', name: 'Client', role: 'Client', departments: ['Client'], department: 'Client', companyName: 'Acme' };
    const item = getNavigationSections(client).primary.find(entry => entry.path === '/clients');
    expect(item).toMatchObject({ label: 'Deliveries', path: '/clients' });
  });

  it('keeps the command palette workspace label role-aware', () => {
    expect(getDeliveryWorkspaceLabel(internalUsers[1])).toBe('Delivery tracker');
    expect(getDeliveryWorkspaceLabel({
      id: 'client',
      name: 'Client',
      role: 'Client',
      departments: ['Client'],
      department: 'Client',
    })).toBe('Deliveries');
  });
});

describe('one home per role (team feedback, 9 Nov 2026)', () => {
  const [boss, pm, hod, staff] = internalUsers;

  it('lands a Project Manager on Manage work, with Portfolio one click away', () => {
    const sections = getNavigationSections(pm);
    expect(sections.primary[0]).toMatchObject({ path: '/manage', label: 'Manage work' });
    expect(sections.primary[1]).toMatchObject({ path: '/tasks', label: 'Portfolio' });
    expect(sections.primary.filter(entry => entry.path === '/manage')).toHaveLength(1);
    expect(sections.primary.some(entry => entry.path === '/')).toBe(false);
    expect(getMobileNavigation(pm).some(entry => entry.path === '/')).toBe(false);
    expect(getMobileNavigation(pm)[0]).toMatchObject({ path: '/manage', label: 'Manage work' });
    expect(getDefaultAccessiblePath(pm)).toBe('/manage');
  });

  it('orders Boss Koo\'s menu as dashboard, Manage work, then the full task list', () => {
    const labels = getNavigationSections(boss).primary.map(entry => entry.label);
    expect(labels.slice(0, 3)).toEqual(['Dashboard', 'Manage work', 'All tasks']);
    expect(labels.filter(label => label === 'Manage work')).toHaveLength(1);
    const mobile = getMobileNavigation(boss).map(entry => entry.label);
    expect(mobile).toEqual(['Dashboard', 'Manage work', 'Deliveries', 'Inbox']);
  });

  it('keeps the agency dashboard for Boss Koo', () => {
    expect(getNavigationSections(boss).primary.some(entry => entry.path === '/')).toBe(true);
    expect(getDefaultAccessiblePath(boss)).not.toBe('/tasks');
  });

  it('limits global New task entry points to Boss Koo and Project Managers', () => {
    expect(canCreateTasksFromAnywhere(boss)).toBe(true);
    expect(canCreateTasksFromAnywhere(pm)).toBe(true);
    [hod, staff].forEach(user => expect(canCreateTasksFromAnywhere(user), user.role).toBe(false));
  });

  it('never lets Staff write tasks by hand, even with the createTasks permission', () => {
    const permitted = { ...staff, permissions: { createTasks: true } } as typeof staff;
    expect(canCreateManualTasks(permitted)).toBe(false);
    expect(canCreateManualTasks(pm)).toBe(true);
  });
});

describe('task return path', () => {
  it('returns to the calendar view the task was opened from', () => {
    expect(readTaskReturnTo(taskReturnState('/calendar', '?view=week'))).toBe('/calendar?view=week');
  });

  it('ignores missing, external and job-list paths', () => {
    expect(readTaskReturnTo(null)).toBeNull();
    expect(readTaskReturnTo({ returnTo: 42 })).toBeNull();
    expect(readTaskReturnTo({ returnTo: 'https://example.com' })).toBeNull();
    expect(readTaskReturnTo({ returnTo: '//example.com' })).toBeNull();
    expect(readTaskReturnTo({ returnTo: '/tasks?taskId=1' })).toBeNull();
  });
});
