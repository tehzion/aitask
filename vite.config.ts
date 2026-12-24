import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tsconfigPaths from "vite-tsconfig-paths";
import { VitePWA } from 'vite-plugin-pwa';
import { visualizer } from 'rollup-plugin-visualizer';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const packageJson = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as { version: string };

const readGitValue = (args: string[]) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};

const fullCommit = process.env.VERCEL_GIT_COMMIT_SHA || readGitValue(['rev-parse', 'HEAD']);
const shortCommit = fullCommit.slice(0, 7);
const commitLabel = shortCommit || (process.env.VERCEL ? 'release' : 'local');
const hasLocalChanges = !process.env.VERCEL && Boolean(readGitValue(['status', '--porcelain']));
const buildTime = new Date().toISOString();

const buildInfoPlugin = (channel: string) => ({
  name: 'aitask-build-info',
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'build-info.json',
      source: `${JSON.stringify({
        version: packageJson.version,
        commit: fullCommit || null,
        channel,
        builtAt: buildTime,
      }, null, 2)}\n`,
    });
  },
});

// A stylesheet in <head> holds back the first paint. Loading it after the
// first-load screen lets that screen show at once; the app's module script still
// waits for the stylesheet, so no page is ever drawn unstyled.
const paintBootScreenFirst = () => ({
  name: 'aitask-paint-boot-screen-first',
  transformIndexHtml: {
    order: 'post' as const,
    handler: (html: string, { bundle }: { bundle?: Record<string, { type: string; fileName: string; name?: string }> }) => {
      // Fetch the app and sign-in page with the first files, not one after the other.
      const preloads = Object.values(bundle || {})
        .filter(file => file.type === 'chunk' && (file.name === 'AppContent' || file.name === 'Login'))
        .map(file => `    <link rel="modulepreload" crossorigin href="/${file.fileName}">\n`)
        .join('');
      const styles = html.match(/[ \t]*<link rel="stylesheet"[^>]*>\n?/g) || [];
      const withoutStyles = styles.reduce((page, tag) => page.replace(tag, ''), html);
      return withoutStyles.replace('    <div id="root"', () => `${styles.join('')}${preloads}    <div id="root"`);
    },
  },
});

const verifyProductionBackend = (mode: string) => {
  if (mode !== 'production') return;
  const loaded = loadEnv(mode, process.cwd(), '');
  const buildEnv = { ...loaded, ...process.env };
  if (process.env.PWA_E2E_LOCAL === 'true') {
    if (buildEnv.VITE_AITASK_BACKEND !== 'local') {
      throw new Error('PWA_E2E_LOCAL builds must explicitly use VITE_AITASK_BACKEND=local.');
    }
    return;
  }
  const passwordResetBypass = buildEnv.VITE_AITASK_ALLOW_PASSWORD_RESET_BYPASS?.trim().toLowerCase();
  if (passwordResetBypass && ['1', 'true', 'yes', 'on'].includes(passwordResetBypass)) {
    throw new Error('Hosted production builds must not enable VITE_AITASK_ALLOW_PASSWORD_RESET_BYPASS.');
  }
  if (buildEnv.VITE_AITASK_BACKEND !== 'supabase') {
    throw new Error('Production builds require VITE_AITASK_BACKEND=supabase.');
  }

  const url = buildEnv.VITE_SUPABASE_URL;
  const key = buildEnv.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error('Production builds require VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.');
  }

  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.supabase.co')) {
    throw new Error('VITE_SUPABASE_URL must be an HTTPS Supabase project URL.');
  }
  if (!key.startsWith('sb_publishable_')) {
    throw new Error('Production must use a modern sb_publishable_ Supabase key.');
  }
};

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  verifyProductionBackend(mode);
  const buildChannel = process.env.VERCEL_ENV || mode;
  return {
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    __APP_COMMIT__: JSON.stringify(commitLabel),
    __APP_BUILD_ID__: JSON.stringify(shortCommit
      ? `${packageJson.version}+${shortCommit}${hasLocalChanges ? '.dev' : ''}`
      : process.env.VERCEL ? packageJson.version : `${packageJson.version}+local${hasLocalChanges ? '.dev' : ''}`),
    __APP_BUILD_TIME__: JSON.stringify(buildTime),
    __APP_BUILD_CHANNEL__: JSON.stringify(buildChannel),
  },
  server: {
    watch: {
      usePolling: true,
    },
  },
  build: {
    manifest: true,
    minify: 'terser',
    terserOptions: { compress: { passes: 2 } },
    // Never emit source maps in production — they expose internal logic & file paths
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          // Router — separate so navigation code doesn't bust the app chunk
          router: ['react-router-dom'],
          // Let Rollup split icons by actual route usage. A single forced
          // registry chunk pulls every lazy route's icons into startup.
          // Auth/data client is loaded on demand and should not inflate the offline shell.
          supabase: ['@supabase/supabase-js'],
          // Reports are lazy-loaded; keep the chart renderer isolated from the
          // authenticated shell and report tables.
          reportsCharts: ['recharts'],
          // State, localization, and class merging load at startup. Share one chunk to
          // reduce request and compression overhead in the eager graph.
          workspaceRuntime: ['./src/store/index.ts', './src/lib/i18n.ts', 'tailwind-merge', 'clsx'],
          // Server and sentence copy: shared by many lazy pages, so give it its own
          // chunk instead of letting it fall into the startup entry.
          pageCopy: ['./src/lib/pageCopy.ts'],
        },
      },
    },
  },
  plugins: [
    buildInfoPlugin(buildChannel),
    paintBootScreenFirst(),
    react({
      babel: {
        plugins: [
          // Only load the dev-locator in development; never ship it to production
          ...(mode === 'development' ? ['react-dev-locator'] : []),
        ],
      },
    }),
    tsconfigPaths(),
    ...(process.env.ANALYZE_BUNDLE === 'true'
      ? [visualizer({
        filename: 'dist/bundle-stats.html',
        template: 'treemap',
        gzipSize: true,
        brotliSize: true,
        open: false,
      })]
      : []),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      includeAssets: ['apple-touch-icon.png'],
      manifest: {
        id: '/',
        name: 'AiTask - Marketing Agency Task Management',
        short_name: 'AiTask',
        description: 'Marketing agency task, project, calendar, and approval management.',
        lang: 'en',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#E5231B',
        background_color: '#F4F6F8',
        icons: [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,svg,png}'],
        globIgnores: ['bundle-stats.html'],
      },
    }),
  ],
  };
});
