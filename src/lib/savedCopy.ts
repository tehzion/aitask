// The database can finish a saved record itself (a date stamp, a progress value,
// a corrected name). These helpers tell whether the stored record says something
// other than what this screen sent, so the screen can pick up the stored one.

/** Record types worth reading back, and the fields the app never sends. */
const NEVER_SENT: Record<string, string[]> = {
  task: ['reviewAccess', 'reviewEvidence', 'reviewDecision', 'workflowStepKind', 'workflowOutputVersion', 'workflowDependenciesReady', 'internalReview'],
  project: [],
  client: ['awaitingPublication'],
  deliverable: [],
};
/** Stamped on every save; a different time alone is not worth a refresh. */
const ALWAYS_DIFFERENT = ['version', 'updatedAt'];

export const isReadBackType = (entityType: string) => entityType in NEVER_SENT;

// Postgres returns object keys in its own order, so compare by value.
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([left], [right]) => (left < right ? -1 : 1))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
};

export const storedCopyDiffers = (entityType: string, sent: Record<string, unknown>, stored: Record<string, unknown>): boolean => {
  const ignored = new Set([...ALWAYS_DIFFERENT, ...(NEVER_SENT[entityType] || [])]);
  return [...new Set([...Object.keys(sent), ...Object.keys(stored)])]
    .some(key => !ignored.has(key) && (sent[key] !== undefined || stored[key] !== undefined) && canonical(sent[key]) !== canonical(stored[key]));
};
