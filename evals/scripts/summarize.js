// Summarizes the simulate reports under ../.evals, from webmcp-evals (run.js)
// and from the Claude runner (claude.js): per case, agent and tool layout, the
// pass rate, tool calls and steps per run, and the model input per run. Claude
// reports carry token counts; webmcp-evals reports don't, so for them the
// input is estimated from the bytes of tool definitions and results.
//
//   node scripts/summarize.js [--since <ISO date>] [--agent <text>] [--calls]

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { LAYOUTS, root } from './suites.js';

const { values: options } = parseArgs({
  options: {
    since: { type: 'string' },
    agent: { type: 'string' },
    calls: { type: 'boolean', default: false },
  },
});
const since = options.since ? Date.parse(options.since) : 0;

const rows = new Map();
for (const path of reportFiles(join(root, '.evals'))) {
  if (statSync(path).mtimeMs < since) continue;
  const layout = path.split('/').find((segment) => LAYOUTS.includes(segment));
  if (!layout) continue;
  const report = JSON.parse(readFileSync(path, 'utf8'));
  const agent =
    report.config?.agent === 'claude-code' ? `claude ${report.config.model}` : 'webmcp-evals';
  if (options.agent && !agent.includes(options.agent)) continue;
  for (const result of report.results?.results ?? []) {
    const key = [result.simulation.name, agent, layout].join('\u0000');
    const row = rows.get(key) ?? { name: result.simulation.name, agent, layout, runs: [] };
    const steps = (result.conversation?.turns ?? []).flatMap((turn) => turn.steps ?? []);
    const calls = steps.flatMap((step) => step.toolCalls ?? []);
    row.runs.push({
      outcome: result.outcome,
      calls: calls.map((call) => `${call.toolName}(${JSON.stringify(call.input)})`),
      steps: steps.length,
      input: modelInput(result, steps),
      reason:
        result.error ?? (result.verdict && !result.verdict.passed ? result.verdict.reasoning : ''),
    });
    rows.set(key, row);
  }
}

const sorted = [...rows.values()].sort(
  (a, b) => compare(a.name, b.name) || compare(a.agent, b.agent) || compare(b.layout, a.layout),
);
const avg = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
console.log('case | agent | layout | pass | avg tool calls | avg steps | avg model input');
console.log('--- | --- | --- | --- | --- | --- | ---');
for (const row of sorted) {
  const passed = row.runs.filter((run) => run.outcome === 'pass').length;
  const inputs = row.runs.map((run) => run.input).filter(Boolean);
  const unit = inputs[0]?.unit;
  console.log(
    [
      row.name,
      row.agent,
      row.layout,
      `${passed}/${row.runs.length}`,
      avg(row.runs.map((run) => run.calls.length)).toFixed(1),
      avg(row.runs.map((run) => run.steps)).toFixed(1),
      unit ? `${(avg(inputs.map((input) => input.value)) / 1000).toFixed(1)}k ${unit}` : '-',
    ].join(' | '),
  );
}
for (const row of sorted) {
  const failures = row.runs.filter((run) => run.outcome !== 'pass');
  if (!options.calls && failures.length === 0) continue;
  console.log(`\n${row.name} · ${row.agent} · ${row.layout}`);
  for (const run of options.calls ? row.runs : failures) {
    console.log(`  ${run.outcome}: ${run.calls.join(' → ') || '(no tool calls)'}`);
    if (run.reason) console.log(`    ${run.reason}`);
  }
}

/** Input tokens (with cache reads and writes), or bytes sent when there are no token counts. */
function modelInput(result, steps) {
  const usage = result.usage;
  if (usage) {
    const value =
      (usage.input_tokens ?? 0) +
      (usage.cache_creation_input_tokens ?? 0) +
      (usage.cache_read_input_tokens ?? 0);
    return { value, unit: 'tokens' };
  }
  if (steps.length === 0) return undefined;
  const value = steps.reduce(
    (sum, step) =>
      sum +
      JSON.stringify(step.availableTools ?? []).length +
      JSON.stringify((step.toolResults ?? []).map((item) => item.output)).length,
    0,
  );
  return { value, unit: 'bytes' };
}

function reportFiles(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return reportFiles(path);
    return /^report-.*\.json$/.test(entry.name) ? [path] : [];
  });
}

function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
