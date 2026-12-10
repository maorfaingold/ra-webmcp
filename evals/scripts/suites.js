// Shared by the runners: which demo page each suite runs on, and the tool layouts.

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Each suite runs on one page of the demo. */
export const SUITES = {
  'orders-list': '/orders',
  'customer-create': '/customers/create',
  'customers-list': '/customers',
  'invoices-list': '/invoices',
  'customer-edit': '/customers/478',
  // Cases that start elsewhere and must open another page and act on it in one reply.
  dashboard: '/',
  'order-edit': '/orders/343',
};

export const LAYOUTS = ['per-resource', 'generic'];

export const baseUrl = (process.env.EVALS_URL ?? 'http://localhost:5174').replace(/\/$/, '');

export const chromeChannel = process.env.EVALS_CHROME_CHANNEL ?? 'chrome';

/** The demo URL for a suite and tool layout. */
export function pageUrl(suite, layout) {
  const query = layout === 'per-resource' ? '?tools=per-resource' : '';
  return `${baseUrl}/${query}#${SUITES[suite]}`;
}

/** Exits with a hint when the demo's eval build isn't served. */
export async function checkDemo() {
  try {
    await fetch(baseUrl);
  } catch {
    fail(
      `The demo's eval build isn't served at ${baseUrl}. Run, from the repo root:\n` +
        '  pnpm --filter demo build:evals && pnpm --filter demo preview:evals',
    );
  }
}

/** Picks the layouts and suites from --layout and --suite. */
export function selection(options) {
  const layouts = options.layout === 'both' ? LAYOUTS : [options.layout];
  if (!layouts.every((layout) => LAYOUTS.includes(layout)))
    fail(`Unknown layout ${options.layout}`);
  const suites = options.suite ? [options.suite] : Object.keys(SUITES);
  if (!suites.every((suite) => suite in SUITES)) fail(`Unknown suite ${options.suite}`);
  return { layouts, suites };
}

export function fail(message) {
  console.error(message);
  process.exit(2);
}
