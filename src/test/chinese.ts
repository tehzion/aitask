import { loadChinese } from '../lib/localeRuntime';

// Import this file in a test that checks Chinese text: the app loads it on demand.
await loadChinese();
