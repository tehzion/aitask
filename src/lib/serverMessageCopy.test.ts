import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { formatMessage } from './messages';
import { translateUiText } from './i18n';
import { loadChinese } from './localeRuntime';
import { userFacingMessage } from './userFacingMessage';
import './pageCopy';
// Loaded with the task screens that show these refusals.
import './hodReviewCopy';
import './staffWorkflowCopy';

const folder = 'supabase/current/functions';
const refusals = new Set<string>();
for (const file of readdirSync(folder)) {
  const sql = readFileSync(`${folder}/${file}`, 'utf8');
  for (const match of sql.matchAll(/(?:message\s*:?=|'error'\s*,|raise exception)\s*'([A-Z](?:[^']|'')+)'/g)) {
    const text = match[1].replace(/''/g, "'");
    if (!text.includes('%')) refusals.add(text);
  }
}

it('shows every refusal from the database in Chinese', async () => {
  await loadChinese();
  expect(refusals.size).toBeGreaterThan(200);
  const missing = [...refusals].filter(text => {
    const shown = userFacingMessage(text);
    const chinese = typeof shown === 'string' ? translateUiText(shown, 'zh') : formatMessage(shown, 'zh');
    return !/\p{Script=Han}/u.test(chinese);
  });
  expect(missing).toEqual([]);
});
