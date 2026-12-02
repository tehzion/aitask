import type { Task } from '../types';

type TaskAssignees = Pick<Task, 'assignedTo' | 'secondaryAssigneeId'>;

export const isSecondaryTaskAssignee = (task: Partial<TaskAssignees>, userId: string | null | undefined) =>
  Boolean(userId && task.secondaryAssigneeId === userId && task.assignedTo !== userId);

export const isTaskAssignee = (task: Partial<TaskAssignees>, userId: string | null | undefined) =>
  Boolean(userId && (task.assignedTo === userId || task.secondaryAssigneeId === userId));

export const getTaskAssigneeIds = (task: TaskAssignees) =>
  [task.assignedTo, task.secondaryAssigneeId].filter((id): id is string => Boolean(id));
