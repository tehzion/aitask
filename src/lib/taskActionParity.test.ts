import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ClientProfile, Project, Task, User } from '../types';
import { canEditTask, getVisibleProjects } from './access';
import { taskTransitionError } from './taskWorkflowAccess';

/**
 * The examples live in the database test, which runs them against the real save
 * command. The app must give the same answers, or someone sees a button that is
 * then refused, or loses one they should have.
 */
const sql = readFileSync(join(process.cwd(), 'supabase/tests/database/task_action_parity.test.sql'), 'utf8');
const shared = JSON.parse(sql.split('$cases$')[1]) as {
  members: Array<Pick<User, 'id' | 'role' | 'departments'>>;
  tasks: Array<Partial<Task> & { id: string }>;
  examples: Array<{ who: string; task: string; to: Task['status']; can: boolean; why: string }>;
  projects: Array<{ who: string; can: boolean; why: string }>;
};

const users = shared.members.map(member => ({ ...member, name: member.id, department: member.departments?.[0] })) as unknown as User[];
const clients = [{ id: 'tap-client', clientName: 'Parity Co', createdBy: 'tap-pm' }] as unknown as ClientProfile[];
const projects = [{
  id: 'tap-project', clientId: 'tap-client', clientName: 'Parity Co', projectName: 'Parity', createdBy: 'tap-pm',
  projectManagerIds: ['tap-pm'], hodMemberIds: ['tap-hod'], staffMemberIds: ['tap-staff', 'tap-staff-two'],
}] as unknown as Project[];
const tasks = shared.tasks.map(task => ({
  title: task.id, clientId: 'tap-client', clientName: 'Parity Co', projectId: 'tap-project', projectName: 'Parity',
  department: 'Designer', createdBy: 'tap-pm', visibility: 'internal', isCompleted: false, ...task,
})) as unknown as Task[];

describe('app and database agree on task actions', () => {
  it.each(shared.examples)('$why', ({ who, task: taskId, to, can }) => {
    const user = users.find(item => item.id === who)!;
    const task = tasks.find(item => item.id === taskId)!;
    const scope = { users, clients, projects };
    const allowed = canEditTask(user, task, [], scope)
      && !taskTransitionError(user, task, { ...task, status: to, isCompleted: to === 'Completed' }, [], scope);
    expect(allowed).toBe(can);
  });
  it.each(shared.projects)('$why', ({ who, can }) => {
    const visible = getVisibleProjects(users.find(item => item.id === who), projects, tasks, [], { users, clients, projects });
    expect(visible.length > 0).toBe(can);
  });
});
