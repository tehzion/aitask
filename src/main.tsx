import { registerPerformanceDiagnostics } from './lib/diagnostics'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import { I18nProvider } from './components/I18nProvider'
import { registerPwaUpdates } from './lib/pwaUpdates'
import { registerChunkRecovery } from './lib/chunkRecovery'
import { registerErrorReporting } from './lib/errorReporting'
import { watchInstallPrompt } from './lib/installApp'
import { getInitialLocale } from './lib/i18n'
import { loadChinese } from './lib/localeRuntime'
import { initializeTheme } from './lib/theme'
import './index.css'

registerPerformanceDiagnostics()
initializeTheme()
registerChunkRecovery()
registerErrorReporting()
registerPwaUpdates()
watchInstallPrompt()

const wantsChinese = getInitialLocale() === 'zh' || new URLSearchParams(window.location.search).get('lang') === 'zh'

// Load the Chinese copy first so the page never flashes English. If it cannot
// load, the app still opens, in English.
const ready = wantsChinese ? loadChinese().catch(() => undefined) : undefined
const render = () => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </I18nProvider>
  </StrictMode>,
)
if (ready) void ready.then(render)
else render()
