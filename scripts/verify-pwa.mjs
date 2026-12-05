import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../dist/${path}`, import.meta.url), 'utf8');

const [manifestSource, indexHtml, serviceWorker, serviceWorkerSource, vercelSource, buildInfoSource, packageSource] = await Promise.all([
  read('manifest.webmanifest'),
  read('index.html'),
  read('sw.js'),
  readFile(new URL('../src/sw.ts', import.meta.url), 'utf8'),
  readFile(new URL('../vercel.json', import.meta.url), 'utf8'),
  read('build-info.json'),
  readFile(new URL('../package.json', import.meta.url), 'utf8'),
]);

const manifest = JSON.parse(manifestSource);
const vercelConfig = JSON.parse(vercelSource);
const buildInfo = JSON.parse(buildInfoSource);
const packageJson = JSON.parse(packageSource);
assert.equal(manifest.name, 'AiTask - Marketing Agency Task Management');
assert.equal(manifest.short_name, 'AiTask');
assert.equal(manifest.start_url, '/');
assert.equal(manifest.scope, '/');
assert.equal(manifest.display, 'standalone');
assert.equal(manifest.theme_color, '#E5231B');
assert.equal(manifest.background_color, '#F4F6F8');

const iconContracts = new Set(manifest.icons.map(icon => `${icon.src}|${icon.sizes}|${icon.purpose}`));
assert(iconContracts.has('/pwa-192x192.png|192x192|any'));
assert(iconContracts.has('/pwa-512x512.png|512x512|any'));
assert(iconContracts.has('/pwa-maskable-512x512.png|512x512|maskable'));

assert.match(indexHtml, /<link rel="manifest" href="\/manifest[.]webmanifest"/);
assert.match(indexHtml, /<link rel="apple-touch-icon" href="\/apple-touch-icon[.]png"/);
assert.match(indexHtml, /<meta name="theme-color" content="#E5231B"/);
assert.match(indexHtml, /id="root"/);
// The production CSP is script-src 'self', which blocks inline scripts, so the
// pre-paint theme loads from its own file. The SPA rewrite must not turn that
// file into index.html.
assert.doesNotMatch(indexHtml, /<script(?![^>]*\ssrc=)[^>]*>/, 'index.html must not contain inline scripts (blocked by the CSP).');
assert.match(indexHtml, /<script src="\/theme-init[.]js"><\/script>/);
assert.match(await read('theme-init.js'), /aitask-color-theme/);
assert(
  vercelConfig.rewrites.every(rule => !new RegExp(`^${rule.source}$`).test('/theme-init.js')),
  'The SPA rewrite must leave /theme-init.js alone.',
);
assert.equal(buildInfo.version, packageJson.version, 'Build-info version must match package.json.');
assert.match(buildInfo.commit || '', /^[0-9a-f]{7,40}$/i, 'Build-info must include the Git commit.');
assert.equal(typeof buildInfo.channel, 'string', 'Build-info must include the build channel.');
assert(!Number.isNaN(Date.parse(buildInfo.builtAt)), 'Build-info must include a valid build timestamp.');

for (const asset of [
  'pwa-192x192.png',
  'pwa-512x512.png',
  'pwa-maskable-512x512.png',
  'apple-touch-icon.png',
]) {
  assert(serviceWorker.includes(asset), `${asset} is missing from the service-worker precache.`);
}

assert(!/supabase[.]co|aitask_app_state/i.test(serviceWorker), 'Supabase data must not be cached by the service worker.');
assert(serviceWorker.includes('aitask-route-assets'), 'Lazy route scripts must be cached after first use.');
assert(serviceWorker.includes('aitask-navigation'), 'Page navigation must use its own network-first cache.');
assert(serviceWorker.includes('navigationPreload'), 'Network-first navigation preload must be enabled.');
assert(/assets\/supabase-[A-Za-z0-9_-]+[.]js/.test(serviceWorker), 'The synchronous Supabase runtime must be in the install-time precache for the offline shell.');
assert.match(serviceWorkerSource, /new NetworkFirst\s*\(/, 'Page navigation must prefer the deployed app over a cached shell.');
assert.doesNotMatch(
  serviceWorkerSource,
  /networkTimeoutSeconds/,
  'A slow production response must not fall back to stale HTML before the network fails.',
);
assert(
  serviceWorker.indexOf('aitask-navigation') < serviceWorker.indexOf('manifest.webmanifest'),
  'The network-first navigation route must be registered before the precache route.',
);
assert(/Dashboard-[A-Za-z0-9_-]+[.]js/.test(serviceWorker), 'Dashboard route must be in the install-time precache for first-time offline deep links.');
assert(/Reports-[A-Za-z0-9_-]+[.]js/.test(serviceWorker), 'Reports route must be in the install-time precache for first-time offline deep links.');
assert(/ReportsCharts-[A-Za-z0-9_-]+[.]js/.test(serviceWorker), 'Report chart code must be in the install-time precache for first-time offline deep links.');
assert(/reportsCharts-[A-Za-z0-9_-]+[.]js/.test(serviceWorker), 'Recharts vendor code must be in the install-time precache for first-time offline deep links.');

const headersFor = (source) => new Map(
  vercelConfig.headers.find(rule => rule.source === source)?.headers.map(header => [header.key, header.value]) || [],
);
assert.match(headersFor('/(.*)').get('Cache-Control') || '', /no-store/, 'HTML routes must not be browser-cached.');
assert.match(headersFor('/sw.js').get('Cache-Control') || '', /no-store/, 'The service worker must not be browser-cached.');
assert.match(headersFor('/assets/(.*)').get('Cache-Control') || '', /immutable/, 'Hashed assets should remain immutable.');
console.log('PWA verification passed: manifest, app shell, icons, and cache boundaries are valid.');
