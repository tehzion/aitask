import type { Task, TaskComment, User } from '../types';
import { isClientLinkMember } from './clientLinkMember';

/**
 * Comments on a client's task are team notes by default; only a message the
 * PM, Boss or HOD chooses to send reaches the client, the way a marketplace
 * keeps the team's working chat apart from the buyer conversation.
 */
export type CommentAudience = 'team' | 'client';

/** The client can open this task and read what is sent to them on it. */
export const isClientFacingTask = (task: Pick<Task, 'visibility' | 'clientName' | 'clientId'>) => (
  task.visibility !== 'internal' && Boolean((task.clientName || '').trim() || task.clientId)
);

/** Staff talk to the team; the people who manage the client relationship talk to the client. */
export const canMessageClient = (user: Pick<User, 'role'> | null | undefined, task: Pick<Task, 'visibility' | 'clientName' | 'clientId'>) => (
  Boolean(user && (user.role === 'Project Manager' || user.role === 'HOD') && isClientFacingTask(task))
);

/**
 * The company has a client portal account that can answer requests on its
 * work. Without one, nothing sent to the client can be answered in the app,
 * so the PM handles the client directly.
 */
export const hasClientAccount = (
  users: readonly Pick<User, 'id' | 'role' | 'companyName' | 'hasLogin'>[],
  task: Pick<Task, 'clientName'>,
) => {
  const key = (task.clientName || '').trim().toLowerCase();
  return Boolean(key) && users.some(user => user.role === 'Client' && (user.companyName || '').trim().toLowerCase() === key
    // A company that once used a private link keeps its member after the link ends.
    && !(isClientLinkMember(user) && user.hasLogin === false));
};

/** Matches the client portal's filter: these never reach the client. */
export const isTeamOnlyComment = (comment: Pick<TaskComment, 'visibility' | 'text'>) => (
  comment.visibility === 'internal' || comment.text.startsWith('Revision requested: ')
);
