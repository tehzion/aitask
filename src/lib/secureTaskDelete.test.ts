import { describe, expect, it } from 'vitest';
import type { WorkspaceOperation } from './secureWorkspace';
import { taskCascadeKeys, withoutTaskCascadeDeletes } from './secureTaskDelete';

const operation = (entityType: string, entityId: string, action: WorkspaceOperation['action'] = 'delete'): WorkspaceOperation => ({
  kind: 'entity', entityType, entityId, action, expectedVersion: 1,
});
const baseline = new Map([
  ['notification:linked', { data: { route: { page: 'tasks', entityId: 'owned-task' } } }],
  ['notification:foreign', { data: { route: { page: 'tasks', entityId: 'other-task' } } }],
  ['notification:project', { data: { route: { page: 'projects', entityId: 'owned-task' } } }],
]);

describe('task notification cleanup commands', () => {
  it('sends the authorized task deletion without an unauthorized notice deletion', () => {
    expect(withoutTaskCascadeDeletes([operation('task', 'owned-task'), operation('notification', 'linked')], baseline))
      .toEqual([operation('task', 'owned-task')]);
  });
  it('does not suppress unrelated notification deletions or other routes', () => {
    const operations = [operation('task', 'owned-task'), operation('notification', 'foreign'), operation('notification', 'project')];
    expect(withoutTaskCascadeDeletes(operations, baseline)).toEqual(operations);
  });
  it('does not treat a task update as a deletion', () => {
    const operations = [operation('task', 'owned-task', 'update'), operation('notification', 'linked')];
    expect(withoutTaskCascadeDeletes(operations, baseline)).toEqual(operations);
  });
  it('preserves notification inserts, read updates, and unknown notices', () => {
    const operations = [operation('task', 'owned-task'), operation('notification', 'linked', 'insert'), operation('notification', 'linked', 'update'), operation('notification', 'unknown')];
    expect(withoutTaskCascadeDeletes(operations, baseline)).toEqual(operations);
  });
  it('leaves the comments and decisions of a deleted task to the server', () => {
    const child = (type: string, id: string, parentId: string) => ({ ...operation(type, id), parentId });
    const kept = child('comment', 'c-other', 'other-task');
    expect(withoutTaskCascadeDeletes([operation('task', 'owned-task'), child('comment', 'c1', 'owned-task'), child('approval', 'a1', 'owned-task'), kept], baseline))
      .toEqual([operation('task', 'owned-task'), kept]);
    expect(withoutTaskCascadeDeletes([child('comment', 'c1', 'owned-task')], baseline)).toHaveLength(1);
  });
  it('forgets everything the server removed with the task', () => {
    const rows = new Map([
      ['comment:c1', { entityType: 'comment', parentId: 'owned-task', data: {} }],
      ['approval:a1', { entityType: 'approval', parentId: 'owned-task', data: {} }],
      ['comment:c2', { entityType: 'comment', parentId: 'other-task', data: {} }],
      ['notification:n1', { entityType: 'notification', data: { title: 'Task Assigned', route: { page: 'tasks', entityId: 'owned-task' } } }],
      ['notification:n2', { entityType: 'notification', data: { title: 'Task Deleted', route: { page: 'tasks', entityId: 'owned-task' } } }],
    ]);
    expect(taskCascadeKeys('owned-task', rows)).toEqual(['comment:c1', 'approval:a1', 'notification:n1']);
  });
});
