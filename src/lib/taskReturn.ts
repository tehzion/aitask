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

// Sign-in, password and public feedback pages sit outside the workspace. Someone
// who opens a task link while signed out passes through sign-in first; closing
// the task must not send them back there.
const OUTSIDE_WORKSPACE = ['/login', '/account', '/feedback'];
const isOutsideWorkspace = (path: string) => OUTSIDE_WORKSPACE.some(prefix => (
  path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`) || path.startsWith(`${prefix}#`)
));

// A same-app workspace path to send someone back to, or null.
export const safeWorkspaceReturnPath = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  if (isOutsideWorkspace(value)) return null;
  return value;
};

const safeReturnPath = (value: unknown): string | null => {
  const path = safeWorkspaceReturnPath(value);
  return path && !isJobListPath(path) ? path : null;
};

export const readTaskReturnTo = (state: unknown): string | null => (
  safeReturnPath((state as TaskReturnState | null | undefined)?.returnTo)
);

type TaskEntry = { taskId: string; returnTo: string };
/** Where someone was on a page when they opened a task from it. */
export type TaskSpot = { taskId: string; path: string; scrollTop: number };

let previousPath: string | null = null;
let taskEntry: TaskEntry | null = null;
let scrolledTo: { path: string; top: number } | null = null;
let leftSpot: TaskSpot | null = null;
let returnedPath: string | null = null;

/** Called as the page scrolls, because the old page is gone once a task opens. */
export const recordPageScroll = (path: string, top: number) => { scrolledTo = { path, top }; };

/** The spot to go back to on this page, given once. Null when nothing was opened from it. */
export const takeTaskSpot = (path: string): TaskSpot | null => {
  if (leftSpot?.path !== path) return null;
  const spot = leftSpot;
  leftSpot = null;
  returnedPath = path;
  return spot;
};

/** True while someone is back on the page they opened a task from. */
export const isReturningTo = (path: string) => leftSpot?.path === path || returnedPath === path;

// The delivery tracker also opens one task by address, from a company's page.
const isTaskPage = (pathname: string, search: string) => pathname === '/tasks'
  || (pathname === '/clients' && new URLSearchParams(search).has('taskId'));
const isSamePage = (path: string, pathname: string) => path === pathname || path.startsWith(`${pathname}?`);

// `replaced` is true when this navigation replaced the previous history entry
// (a redirect, such as sign-in or the first-password step). That page is gone
// from history and was never where the person chose to be, so it is not a page
// to return to.
export const recordTaskEntry = (pathname: string, search: string, replaced = false) => {
  const path = `${pathname}${search}`;
  if (returnedPath !== path) returnedPath = null;
  if (isTaskPage(pathname, search)) {
    const cameFrom = previousPath && !replaced && !isSamePage(previousPath, pathname) ? safeReturnPath(previousPath) : null;
    if (cameFrom) {
      const taskId = new URLSearchParams(search).get('taskId');
      taskEntry = taskId ? { taskId, returnTo: cameFrom } : null;
      leftSpot = taskId ? { taskId, path: cameFrom, scrollTop: scrolledTo?.path === cameFrom ? scrolledTo.top : 0 } : null;
    }
  } else {
    taskEntry = null;
    if (leftSpot?.path !== path) leftSpot = null;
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
  scrolledTo = null;
  leftSpot = null;
  returnedPath = null;
};
