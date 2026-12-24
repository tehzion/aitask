type ChineseCopy = typeof import('./chineseCopy');

let chinese: ChineseCopy | null = null;
let loading: Promise<void> | null = null;

/** The Chinese copy, or null until loadChinese() has finished. */
export const getChinese = () => chinese;

/** Loads the Chinese copy once. A failed load can be tried again. */
export const loadChinese = (): Promise<void> => {
  if (chinese) return Promise.resolve();
  loading ??= import('./chineseCopy').then(copy => {
    // Chunk recovery resolves a failed import with nothing while it reloads the page.
    if (!copy) throw new Error('The Chinese copy did not load.');
    chinese = copy;
  }).finally(() => { loading = null; });
  return loading;
};
