// Many pages (calendar, dashboards, inbox, search, client portal) open one task
// in the job list with `/tasks?taskId=…`. Closing that task used to only clear
// the id, leaving people on the full job list instead of where they came from.
//
// Two ways to know the page to go back to:
// - a link can pass its own address as router state (`taskReturnState`), which
//   survives a page refresh;
// - `recordTaskEntry` runs on every route change and remembers the page someone
//   was on when they arrived at a task from outside the job list.
// Only same-app paths outside the job list are ever returned.

export type TaskReturnState = { returnTo?: string };

export const taskReturnState = (pathname: string, search = ''): TaskReturnState => ({
  returnTo: `${pathname}${search}`,
});

const isJobListPath = (path: string) => path === '/tasks' || path.startsWith('/tasks?') || path.startsWith('/tasks/');

const safeReturnPath = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  if (isJobListPath(value)) return null;
  return value;
};

export const readTaskReturnTo = (state: unknown): string | null => (
  safeReturnPath((state as TaskReturnState | null | undefined)?.returnTo)
);

type TaskEntry = { taskId: string; returnTo: string };

let previousPath: string | null = null;
let taskEntry: TaskEntry | null = null;

export const recordTaskEntry = (pathname: string, search: string) => {
  const path = `${pathname}${search}`;
  if (pathname === '/tasks') {
    const cameFrom = previousPath ? safeReturnPath(previousPath) : null;
    if (cameFrom) {
      const taskId = new URLSearchParams(search).get('taskId');
      taskEntry = taskId ? { taskId, returnTo: cameFrom } : null;
    }
  } else {
    taskEntry = null;
  }
  previousPath = path;
};

// Where closing this task should go, or null to stay on the job list.
export const resolveTaskReturnTo = (state: unknown, taskId: string | null | undefined): string | null => {
  if (!taskId) return null;
  const fromState = readTaskReturnTo(state);
  if (fromState) return fromState;
  return taskEntry?.taskId === taskId ? taskEntry.returnTo : null;
};

export const resetTaskEntryForTests = () => {
  previousPath = null;
  taskEntry = null;
};
