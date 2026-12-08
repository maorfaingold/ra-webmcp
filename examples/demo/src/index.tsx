import { createRoot } from 'react-dom/client';
import { createHashRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';

import App from './App';
import { evalMode } from './evalMode';

// ra-webmcp addition: in eval mode, start signed in (see evalMode.ts).
if (evalMode) localStorage.setItem('username', 'demo');

// ra-webmcp change: provide the router instead of letting <Admin> create one.
// ra-core 5.15 asks react-router not to wrap navigations in startTransition
// through the react-router 6 flag `future.v7_startTransition: false`, which
// react-router 7 ignores. As a transition, the redirect to /login after
// checkAuth fails kept being interrupted by the logout's own updates, so the
// signed-out login page stayed blank. `useTransitions={false}` restores the
// behavior react-admin expects.
const router = createHashRouter([{ path: '*', element: <App /> }]);

const container = document.getElementById('root');
if (!container) {
    throw new Error('No container found');
}
createRoot(container).render(
    <RouterProvider router={router} useTransitions={false} />
);
