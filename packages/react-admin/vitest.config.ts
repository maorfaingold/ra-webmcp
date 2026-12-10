import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const coreSrc = (file: string) => fileURLToPath(new URL(`../core/src/${file}`, import.meta.url));

export default defineConfig({
  resolve: {
    // Test against core's sources, so tests don't need a build first.
    alias: [
      { find: /^@ra-webmcp\/core$/, replacement: coreSrc('index.ts') },
      { find: /^@ra-webmcp\/core\/testing$/, replacement: coreSrc('testing.ts') },
    ],
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test-setup.ts'],
  },
});
