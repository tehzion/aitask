import { buildRuleParitySql } from '../../scripts/build-rule-parity.mjs';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import rules from '../../supabase/tests/shared/task_rules.json';
import type { ClientProfile, Project, Task, User } from '../types';
import { canDeleteTask, canEditTask, canViewTask } from './access';
import { taskTransitionError } from './taskWorkflowAccess';

/**
 * The app's answers for supabase/tests/shared/task_rules.json. The database is
 * held to the same file by supabase/tests/database/rule_parity.test.sql.
 * `allowed` is what the app does; `knownDifferences` lists where the database
 * still answers differently.
 */
const members = rules.members.map(member => ({ ...member, name: member.id, department: member.departments[0], hasLogin: true })) as unknown as User[];
const scope = {
  users: members,
  clients: rules.clients as unknown as ClientProfile[],
  projects: rules.projects as unknown as Project[],
};

const appAllows = (user: User, task: Task, action: string) => {
  if (action === 'view') return canViewTask(user, task, [], scope);
  if (action === 'delete') return canDeleteTask(user, task, [], scope);
  if (action === task.status) return canEditTask(user, task, [], scope);
  return canEditTask(user, task, [], scope)
    && !taskTransitionError(user, task, { ...task, status: action, isCompleted: action === 'Completed' } as Task, [], scope);
};

const allowed = rules.allowed as Record<string, Record<string, string[]>>;

describe('shared rule examples: the app', () => {
  const cases = rules.tasks.flatMap(task => rules.actions.map(action => ({ task: task as unknown as Task, action })));
  it.each(cases)('$action: $task.id', ({ task, action }) => {
    expect(members.filter(user => appAllows(user, task, action)).map(user => user.id).sort())
      .toEqual(allowed[task.id][action]);
  });

  it('is what the database test was generated from', () => {
    expect(readFileSync('supabase/tests/database/rule_parity.test.sql', 'utf8') === buildRuleParitySql(rules),
      'Run: node scripts/build-rule-parity.mjs').toBe(true);
  });
});
