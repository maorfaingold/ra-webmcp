import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const workspace = (path: string) =>
    fileURLToPath(new URL(`../../packages/${path}`, import.meta.url));

export default defineConfig({
    plugins: [react()],
    resolve: {
        // Use the workspace packages' sources: no build step, and edits reload.
        alias: [
            {
                find: /^ra-webmcp$/,
                replacement: workspace('react-admin/src/index.ts'),
            },
            {
                find: /^@ra-webmcp\/core$/,
                replacement: workspace('core/src/index.ts'),
            },
        ],
        // One copy of each shared library, whichever package imports it.
        dedupe: [
            'react',
            'react-dom',
            'ra-core',
            'react-router',
            'react-router-dom',
            '@tanstack/react-query',
        ],
    },
    server: { port: 5173 },
    base: './',
    build: { sourcemap: true },
});
