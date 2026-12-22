import type { BaselineRow, WorkspaceOperation } from './secureWorkspace';

type CascadeRow = Pick<BaselineRow, 'data'> & Partial<Pick<BaselineRow, 'entityType' | 'parentId'>>;

const isTaskChild = (entityType?: string) => entityType === 'comment' || entityType === 'approval';

const routedTaskId = (data?: Record<string, unknown>) => {
  const route = data?.route as Record<string, unknown> | undefined;
  return route && typeof route === 'object' && route.page === 'tasks' ? String(route.entityId) : undefined;
};

/**
 * PostgreSQL removes a deleted task's notices, comments and decisions after
 * authorizing the task deletion. Asking to delete them as well would refuse the
 * whole save, because a member may delete only their own comments.
 */
export const withoutTaskCascadeDeletes = (
  operations: WorkspaceOperation[],
  baseline: ReadonlyMap<string, Pick<BaselineRow, 'data'>>,
): WorkspaceOperation[] => {
  const deletedTasks = new Set(operations
    .filter(operation => operation.entityType === 'task' && operation.action === 'delete')
    .map(operation => operation.entityId));
  if (deletedTasks.size === 0) return operations;
  return operations.filter(operation => {
    if (operation.action !== 'delete') return true;
    if (isTaskChild(operation.entityType)) return !operation.parentId || !deletedTasks.has(operation.parentId);
    if (operation.entityType !== 'notification') return true;
    const taskId = routedTaskId(baseline.get(`notification:${operation.entityId}`)?.data);
    return !taskId || !deletedTasks.has(taskId);
  });
};

/** Rows the server removed together with a deleted task, so the next save does not ask for them again. */
export const taskCascadeKeys = (taskId: string, baseline: ReadonlyMap<string, CascadeRow>): string[] => (
  [...baseline].filter(([, row]) => (isTaskChild(row.entityType) && row.parentId === taskId)
    || (row.entityType === 'notification' && routedTaskId(row.data) === taskId && row.data.title !== 'Task Deleted')).map(([key]) => key)
);
