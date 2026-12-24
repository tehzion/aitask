import type { Deliverable, Task } from '../types';
import { compareClientDeliveryTasks, getClientDeliveryStage } from './clientPortal';
import { isDeliverableWorkDone } from './serviceManagement';
import { averageTaskProgress } from './taskProgress';
import { parseOptionalDate } from './utils';

/**
 * One thing the client is getting, as the client sees it.
 *
 * A deliverable is made in steps (script approval, editing, posting), and each
 * step is a task. The client is shown the finished item once, never the steps
 * (owner decision, 24 Dec 2026). Work outside a deliverable is its own item.
 *
 * It keeps the shape of a task, so every client page sorts, dates and labels it
 * with the same rules. `id` is the step to open: the one waiting for the
 * client's answer when there is one.
 */
export type ClientDelivery = Task & {
  /** Every shared step behind this item. Empty when the team shared none. */
  steps: Task[];
  deliverable?: Deliverable;
  progress: number;
  /** Said instead of the usual stage name. */
  stageLabel?: string;
};

const dueTime = (task: Task) => parseOptionalDate(task.dueDate)?.getTime();
const byDate = (left: Task, right: Task) => (dueTime(left) ?? Infinity) - (dueTime(right) ?? Infinity)
  || (left.workflowStepOrder || 0) - (right.workflowStepOrder || 0)
  || left.id.localeCompare(right.id);
const byCreated = (left: { createdAt: string }, right: { createdAt: string }) => left.createdAt.localeCompare(right.createdAt);

const uniqueBy = <T>(items: T[], key: (item: T) => string) => [...new Map(items.map(item => [key(item), item] as const).reverse()).values()].reverse();

const emptyTask = (deliverable: Deliverable): Task => ({
  id: `deliverable:${deliverable.id}`, clientId: deliverable.clientId, clientName: deliverable.clientName, deliverableId: deliverable.id,
  title: deliverable.title, description: '', serviceType: '', department: 'Client', assignedTo: '', createdBy: '', startDate: '', dueDate: '',
  status: 'Pending', priority: 'Medium', isCompleted: false, completionPercentage: 0, revisionCount: 0, clientApprovalStatus: 'Pending',
  isRecurring: false, visibility: 'client-visible', updatedAt: deliverable.updatedAt,
} as Task);

const fromDeliverable = (deliverable: Deliverable, steps: Task[], now: Date): ClientDelivery => {
  const live = steps.filter(step => step.status !== 'Cancelled').sort(byDate);
  const review = live.filter(step => getClientDeliveryStage(step, now) === 'needs_review').sort(compareClientDeliveryTasks)[0];
  const open = live.filter(step => getClientDeliveryStage(step, now) !== 'delivered');
  const done = isDeliverableWorkDone(deliverable);
  // The item is expected when its last dated step is.
  const last = [...live].reverse().find(step => dueTime(step) !== undefined);
  const main = review
    || (done ? live.find(step => step.id === deliverable.primaryTaskId) || live[live.length - 1] : open[0] || live[live.length - 1])
    || steps[0] || emptyTask(deliverable);
  const cancelled = steps.length > 0 && live.length === 0 && !done;

  const state: Partial<Task> = review ? {}
    : done ? { status: 'Completed', isCompleted: true, clientApprovalStatus: 'Approved', completedAt: deliverable.deliveredAt || live.map(step => step.completedAt || '').sort().pop() || deliverable.updatedAt, updatedAt: deliverable.deliveredAt || deliverable.updatedAt || main.updatedAt }
      : cancelled ? { status: 'Cancelled', isCompleted: false }
        : {
          status: deliverable.status === 'Planned' && live.every(step => step.status === 'Pending') ? 'Pending' : 'In Progress',
          isCompleted: false, completedAt: undefined,
          clientApprovalStatus: open.some(step => step.clientApprovalStatus === 'Rejected') ? 'Rejected' : 'Pending',
        };
  return {
    ...main,
    title: deliverable.title,
    deliverableId: deliverable.id,
    serviceType: (last || main).serviceType,
    // A step's own brief ("Post the reel") is not about the finished item.
    description: review || steps.length === 1 ? main.description : '',
    startDate: (last || main).startDate,
    // Every shared step is over but the team is not finished: no promised date is left.
    dueDate: !review && !done && live.length > 0 && open.length === 0 ? '' : last?.dueDate || main.dueDate,
    dateChange: last?.dateChange,
    extensionRequest: last?.extensionRequest,
    clientRating: review ? main.clientRating : steps.find(step => step.clientRating)?.clientRating,
    outputAttachments: uniqueBy([main, ...steps].flatMap(step => step.outputAttachments || []), file => `${file.bucket}:${file.path}`),
    comments: steps.flatMap(step => step.comments || []).sort(byCreated),
    approvalHistory: steps.flatMap(step => step.approvalHistory || []).sort(byCreated),
    // Internal working notes of one step say nothing about the whole item.
    workState: undefined,
    ...state,
    steps,
    deliverable,
    // Not full while the team still has something to do.
    progress: done && !review ? 100 : Math.min(99, averageTaskProgress(live, [], true)),
    ...(done && !review && deliverable.status === 'Ready' ? { stageLabel: 'Done' } : {}),
  };
};

/**
 * `tasks` is the work this client may see and `deliverables` their published
 * items. A step whose deliverable is unknown stays visible as its own item.
 */
export const buildClientDeliveries = (tasks: readonly Task[], deliverables: readonly Deliverable[], now = new Date()): ClientDelivery[] => {
  const ownerOf = new Map<string, string>();
  deliverables.forEach(item => {
    [...(item.taskIds || []), ...(item.primaryTaskId ? [item.primaryTaskId] : [])].forEach(id => { if (!ownerOf.has(id)) ownerOf.set(id, item.id); });
  });
  const known = new Set(deliverables.map(item => item.id));
  const steps = new Map<string, Task[]>();
  const single: ClientDelivery[] = [];
  tasks.forEach(task => {
    const owner = task.deliverableId && known.has(task.deliverableId) ? task.deliverableId : ownerOf.get(task.id);
    if (owner) steps.set(owner, [...(steps.get(owner) || []), task]);
    else single.push({ ...task, steps: [task], progress: averageTaskProgress([task], [], true) });
  });
  return [...deliverables.map(item => fromDeliverable(item, steps.get(item.id) || [], now)), ...single];
};

/** Finds the item a link belongs to, whichever of its steps the link names. */
export const findClientDelivery = (deliveries: readonly ClientDelivery[], taskId: string | null | undefined) => (
  taskId ? deliveries.find(item => item.steps.some(step => step.id === taskId)) : undefined
);

/** Where an item opens. One without shared steps is only listed on the services page. */
export const getClientDeliveryPath = (delivery: ClientDelivery) => delivery.steps.length > 0
  ? `/tasks?taskId=${encodeURIComponent(delivery.id)}`
  : `/clients/${encodeURIComponent(delivery.clientId || '')}?tab=deliveries&cycleId=${encodeURIComponent(delivery.deliverable?.cycleId || '')}`;
