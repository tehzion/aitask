// Lists browser tests that failed and then passed on a retry, so an unreliable
// test is visible even when the run is green. It never fails the run itself.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file || !existsSync(file)) {
  console.log('[flaky] No browser test report was written.');
  process.exit(0);
}
const flaky = [];
const visit = (suite, titles) => {
  for (const spec of suite.specs ?? []) {
    if (spec.tests.some(test => test.status === 'flaky')) {
      flaky.push(`${spec.file}:${spec.line} ${[...titles, spec.title].join(' > ')}`);
    }
  }
  for (const child of suite.suites ?? []) visit(child, child.title === child.file ? titles : [...titles, child.title]);
};
for (const suite of JSON.parse(readFileSync(file, 'utf8')).suites ?? []) visit(suite, []);
const report = flaky.length
  ? `### ${flaky.length} test(s) passed only on a retry\n\n${flaky.map(name => `- ${name}`).join('\n')}\n`
  : 'No browser test needed a retry.\n';
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
