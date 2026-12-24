import React from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import BootScreen from './components/BootScreen';
import { settleBootScreen } from './lib/bootScreen';

// Keep the authenticated runtime (store, Supabase client, and workspace
// components) out of the entry graph. The runtime is still loaded immediately
// for the application shell, but public entry points can paint the loading
// state without parsing the full workspace store first.
const AppContent = React.lazy(() => import('./app/AppContent'));

const router = createBrowserRouter([{ path: '*', element: <AppContent /> }]);

function App() {
  React.useLayoutEffect(settleBootScreen, []);
  return (
    <React.Suspense fallback={<BootScreen />}>
      <RouterProvider router={router} />
    </React.Suspense>
  );
}

export default App;
