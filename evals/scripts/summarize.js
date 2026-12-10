// Summarizes the simulate reports in ../.evals: per case and tool layout, the
// pass rate, tool calls, steps, and bytes sent to the model per run (tool
// definitions and tool results; reports carry no token counts).
//
//   node scripts/summarize.js [--since <ISO date>] [--calls]

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '.evals');
const { values: options } = parseArgs({
  options: { since: { type: 'string' }, calls: { type: 'boolean', default: false } },
});
const since = options.since ? Date.parse(options.since) : 0;

const rows = new Map();
for (const layout of safeReaddir(root)) {
  for (const suite of safeReaddir(join(root, layout))) {
    const dir = join(root, layout, suite);
    for (const file of safeReaddir(dir).filter((name) => name.endsWith('.json'))) {
      const path = join(dir, file);
      if (statSync(path).mtimeMs < since) continue;
      const report = JSON.parse(readFileSync(path, 'utf8'));
      for (const result of report.results?.results ?? []) {
        const key = `${result.simulation.name}\u0000${layout}`;
        const row = rows.get(key) ?? {
          name: result.simulation.name,
          layout,
          runs: [],
        };
        const steps = (result.conversation?.turns ?? []).flatMap((turn) => turn.steps ?? []);
        const calls = steps.flatMap((step) => step.toolCalls ?? []);
        const bytes = steps.reduce(
          (sum, step) =>
            sum +
            JSON.stringify(step.availableTools ?? []).length +
            JSON.stringify((step.toolResults ?? []).map((item) => item.output)).length,
          0,
        );
        row.runs.push({
          outcome: result.outcome,
          calls: calls.map((call) => `${call.toolName}(${JSON.stringify(call.input)})`),
          steps: steps.length,
          bytes,
          reason:
            result.error ??
            (result.verdict && !result.verdict.passed ? result.verdict.reasoning : ''),
        });
        rows.set(key, row);
      }
    }
  }
}

const sorted = [...rows.values()].sort((a, b) =>
  a.name === b.name ? (a.layout < b.layout ? 1 : -1) : a.name < b.name ? -1 : 1,
);
const avg = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
console.log('case | layout | pass | avg tool calls | avg steps | avg KB sent');
console.log('--- | --- | --- | --- | --- | ---');
for (const row of sorted) {
  const passed = row.runs.filter((run) => run.outcome === 'pass').length;
  console.log(
    [
      row.name,
      row.layout,
      `${passed}/${row.runs.length}`,
      avg(row.runs.map((run) => run.calls.length)).toFixed(1),
      avg(row.runs.map((run) => run.steps)).toFixed(1),
      (avg(row.runs.map((run) => run.bytes)) / 1024).toFixed(0),
    ].join(' | '),
  );
}
for (const row of sorted) {
  const failures = row.runs.filter((run) => run.outcome !== 'pass');
  if (!options.calls && failures.length === 0) continue;
  console.log(`\n${row.name} · ${row.layout}`);
  for (const run of options.calls ? row.runs : failures) {
    console.log(`  ${run.outcome}: ${run.calls.join(' → ') || '(no tool calls)'}`);
    if (run.reason) console.log(`    ${run.reason}`);
  }
}

function safeReaddir(path) {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
}
