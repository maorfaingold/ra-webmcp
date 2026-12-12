import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const workspace = (path: string) =>
    fileURLToPath(new URL(`../../packages/${path}`, import.meta.url));

/**
 * ra-webmcp addition: Chrome's WebMCP origin trial token, from
 * VITE_ORIGIN_TRIAL_TOKEN (the hosted demo's build sets it). With it, Chrome
 * 149 or newer turns on WebMCP for the demo's origin without a flag. A token
 * only works on the origin it was registered for.
 */
const originTrial = (token: string | undefined): Plugin => ({
    name: 'ra-webmcp-origin-trial',
    transformIndexHtml: () =>
        token
            ? [
                  {
                      tag: 'meta',
                      attrs: { 'http-equiv': 'origin-trial', content: token },
                      injectTo: 'head-prepend',
                  },
              ]
            : [],
});

export default defineConfig(({ mode }) => ({
    plugins: [
        react(),
        originTrial(
            loadEnv(
                mode,
                process.cwd(),
                'VITE_'
            ).VITE_ORIGIN_TRIAL_TOKEN?.trim()
        ),
    ],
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
}));
