// Runs the webmcp-evals suites against the demo's eval build, for each tool
// layout. See ../README.md for setup.
//
//   node scripts/run.js smoke [--layout per-resource|generic|both] [--suite name]
//   node scripts/run.js simulate --model <provider:model> [--judge-model <provider:model>]
//                                [--runs n] [--layout ...] [--suite name]

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { checkDemo, chromeChannel, fail, pageUrl, root, selection } from './suites.js';

const bin = join(root, 'node_modules', '.bin', 'webmcp-evals');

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
const { layouts, suites } = selection(options);
await checkDemo();

const results = [];
for (const layout of layouts) {
  for (const suite of suites) {
    const file =
      mode === 'smoke'
        ? join(root, 'smoke', layout, `${suite}.evals.json`)
        : join(root, 'suites', `${suite}.simulations.json`);
    if (!existsSync(file)) continue;
    const url = pageUrl(suite, layout);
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
    const { code, output } = await run(bin, [...args, '--chrome-channel', chromeChannel]);
    // webmcp-evals only counts a string `error` as a failed call; ra-webmcp
    // returns { error: { code, message } }, also nested (the open tool reports
    // a page tool's error under list or form), so smoke checks for it here.
    const toolErrors =
      mode === 'smoke' ? output.match(/PASS: Output: [^\n]*"error":\{"code"[^\n]*/g) : null;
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
