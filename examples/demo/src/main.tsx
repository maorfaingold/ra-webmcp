import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

// Placeholder until the react-admin demo lands (week 1, step 2).
const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 24 }}>
      <h1>ra-webmcp demo</h1>
      <p>The react-admin demo app arrives in step 2.</p>
    </main>
  </StrictMode>,
);
