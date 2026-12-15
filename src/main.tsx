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
import { initializeTheme } from './lib/theme'
import './index.css'

registerPerformanceDiagnostics()
initializeTheme()
registerChunkRecovery()
registerErrorReporting()
registerPwaUpdates()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </I18nProvider>
  </StrictMode>,
)
