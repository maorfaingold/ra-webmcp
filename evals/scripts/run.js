// Runs the webmcp-evals suites against the demo's eval build, for each tool
// layout. See ../README.md for setup.
//
//   node scripts/run.js smoke [--layout per-resource|generic|both] [--suite name]
//   node scripts/run.js simulate --model <provider:model> [--judge-model <provider:model>]
//                                [--runs n] [--layout ...] [--suite name]

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bin = join(root, 'node_modules', '.bin', 'webmcp-evals');

/** Each suite runs on one page of the demo. */
const SUITES = {
  'orders-list': '/orders',
  'customer-create': '/customers/create',
  'customers-list': '/customers',
  'invoices-list': '/invoices',
  'customer-edit': '/customers/478',
};
const LAYOUTS = ['per-resource', 'generic'];

const [mode, ...rest] = process.argv.slice(2);
const { values: options } = parseArgs({
  args: rest,
  options: {
    layout: { type: 'string', default: 'both' },
    suite: { type: 'string' },
    model: { type: 'string' },
    'judge-model': { type: 'string' },
    runs: { type: 'string', default: '1' },
    verbose: { type: 'boolean', short: 'v', default: false },
  },
});

if (mode !== 'smoke' && mode !== 'simulate') fail('Usage: run.js smoke|simulate [options]');
if (mode === 'simulate' && !options.model) {
  fail('simulate needs --model, such as --model google:gemini-3.5-flash (it calls a paid API).');
}
const layouts = options.layout === 'both' ? LAYOUTS : [options.layout];
if (!layouts.every((layout) => LAYOUTS.includes(layout))) fail(`Unknown layout ${options.layout}`);
const suites = options.suite ? [options.suite] : Object.keys(SUITES);
if (!suites.every((suite) => suite in SUITES)) fail(`Unknown suite ${options.suite}`);

const baseUrl = (process.env.EVALS_URL ?? 'http://localhost:5174').replace(/\/$/, '');
const channel = process.env.EVALS_CHROME_CHANNEL ?? 'chrome';

try {
  await fetch(baseUrl);
} catch {
  fail(
    `The demo's eval build isn't served at ${baseUrl}. Run, from the repo root:\n` +
      '  pnpm --filter demo build:evals && pnpm --filter demo preview:evals',
  );
}

const results = [];
for (const layout of layouts) {
  for (const suite of suites) {
    const file =
      mode === 'smoke'
        ? join(root, 'smoke', layout, `${suite}.evals.json`)
        : join(root, 'suites', `${suite}.simulations.json`);
    if (!existsSync(file)) continue;
    const query = layout === 'generic' ? '?tools=generic' : '';
    const url = `${baseUrl}/${query}#${SUITES[suite]}`;
    const args =
      mode === 'smoke'
        ? ['smoke', '-u', url, '-e', file, '-v']
        : [
            'simulate',
            '-u',
            url,
            '-s',
            file,
            '--model',
            options.model,
            '--judge-model',
            options['judge-model'] ?? options.model,
            '--runs',
            options.runs,
            // Per navigation, setup call and judge request; free tiers can be slow.
            '--timeout',
            '120000',
            '--reporter',
            'console',
            'json',
            'html',
            '--output-dir',
            join(root, '.evals', layout, suite),
            ...(options.verbose ? ['-v'] : []),
          ];
    console.log(`\n=== ${mode} · ${layout} · ${suite} (${url})`);
    const { code, output } = await run(bin, [...args, '--chrome-channel', channel]);
    // webmcp-evals only counts a string `error` as a failed call; ra-webmcp
    // returns { error: { code, message } }, so smoke checks for it here.
    const toolErrors = mode === 'smoke' ? output.match(/PASS: Output: \{"error":\{[^\n]*/g) : null;
    if (toolErrors) for (const line of toolErrors) console.log(`  tool error: ${line.slice(14)}`);
    results.push({ layout, suite, ok: code === 0 && !toolErrors });
  }
}

console.log('\nSummary');
for (const { layout, suite, ok } of results) {
  console.log(`  ${ok ? 'pass' : 'FAIL'}  ${layout.padEnd(12)} ${suite}`);
}
process.exit(results.every((result) => result.ok) ? 0 : 1);

function run(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
      process.stdout.write(chunk);
    });
    child.on('close', (code) => resolve({ code, output }));
  });
}

function fail(message) {
  console.error(message);
  process.exit(2);
}
