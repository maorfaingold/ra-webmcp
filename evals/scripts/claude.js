// Runs the simulate suites with Claude Code as the browser agent, through the
// user's Claude subscription instead of an API key. See ../README.md.
//
//   node scripts/claude.js [--model sonnet] [--judge-model sonnet] [--runs n]
//                          [--layout per-resource|generic|both] [--suite name]
//                          [--case text] [-v]
//
// For each case: open the demo page in headless Chrome (native WebMCP), run the
// case's setup calls, serve the page's WebMCP tools as an MCP server on
// localhost, and run `claude -p` with only those tools and no user settings,
// plugins or CLAUDE.md. Then check the final page with the case's DOM
// assertions and, when they pass, ask a second `claude -p` to judge the
// transcript against the case's success criteria. Reports have the shape of
// webmcp-evals' simulate reports, so summarize.js reads both.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import puppeteer from 'puppeteer-core';

import { checkDemo, chromeChannel, fail, pageUrl, root, selection } from './suites.js';

const { values: options } = parseArgs({
  options: {
    model: { type: 'string', default: 'sonnet' },
    'judge-model': { type: 'string' },
    runs: { type: 'string', default: '1' },
    layout: { type: 'string', default: 'both' },
    suite: { type: 'string' },
    case: { type: 'string' },
    verbose: { type: 'boolean', short: 'v', default: false },
  },
});
const model = options.model;
const judgeModel = options['judge-model'] ?? model;
const runs = Number(options.runs);
if (!Number.isInteger(runs) || runs < 1) fail('--runs must be a positive integer');
const { layouts, suites } = selection(options);

const SERVER_NAME = 'page';
const TOOL_PREFIX = `mcp__${SERVER_NAME}__`;
const DEFAULT_MAX_DURATION_MS = 300_000;
const JUDGE_TIMEOUT_MS = 180_000;

// Kept close in meaning to webmcp-evals' built-in agent prompt, so results
// from both runners are comparable.
const AGENT_PROMPT =
  'You are an agent helping a user with the web page open in their browser, through the ' +
  "page's tools. Use the tools when you need the page's content or need to act on it, and " +
  `never make more tool calls than the task needs. Today's date is ${new Date().toDateString()}.`;

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    passed: { type: 'boolean' },
    reasoning: { type: 'string' },
    evidence: { type: 'array', items: { type: 'string' } },
  },
  required: ['passed', 'reasoning', 'evidence'],
  additionalProperties: false,
};

/** Flags that keep the user's own Claude Code setup out of the runs. */
const ISOLATION = [
  '--setting-sources',
  '',
  '--strict-mcp-config',
  '--tools',
  '',
  '--disable-slash-commands',
  '--no-session-persistence',
];

await checkDemo();
const groups = new Map();
try {
  for (let run = 1; run <= runs; run++) {
    for (const layout of layouts) {
      for (const suite of suites) {
        const file = join(root, 'suites', `${suite}.simulations.json`);
        const cases = JSON.parse(readFileSync(file, 'utf8')).filter(
          (item) => !options.case || item.name.toLowerCase().includes(options.case.toLowerCase()),
        );
        for (const simulation of cases) {
          const url = pageUrl(suite, layout);
          console.log(`\n=== run ${run} · ${layout} · ${suite} · ${simulation.name}`);
          const result = await runCase(url, simulation, run);
          const calls = result.conversation.turns.flatMap((turn) =>
            turn.steps.flatMap((step) => step.toolCalls.map((call) => call.toolName)),
          );
          console.log(
            `    ${result.outcome.toUpperCase()}  calls: ${calls.join(' → ') || '(none)'}`,
          );
          if (result.error) console.log(`    error: ${result.error}`);
          if (result.verdict && !result.verdict.passed) {
            console.log(`    judge: ${result.verdict.reasoning}`);
          }
          for (const item of result.assertionResults.filter((a) => a.outcome !== 'pass')) {
            console.log(
              `    assertion ${item.assertion.selector}: expected ${JSON.stringify(item.expected)}, got ${JSON.stringify(item.actual)}`,
            );
          }
          const key = `${layout}/${suite}`;
          const group = groups.get(key) ?? { layout, suite, url, results: [] };
          group.results.push(result);
          groups.set(key, group);
        }
      }
    }
  }
} finally {
  writeReports();
}

function writeReports() {
  const stamp = Date.now();
  let failed = false;
  console.log('\nSummary');
  for (const { layout, suite, url, results } of groups.values()) {
    const dir = join(root, '.evals', `claude-${model}`, layout, suite);
    mkdirSync(dir, { recursive: true });
    const count = (outcome) => results.filter((result) => result.outcome === outcome).length;
    const report = {
      config: { agent: 'claude-code', model, judgeModel, url },
      results: {
        results,
        simulationCount: results.length,
        passCount: count('pass'),
        failCount: count('fail'),
        errorCount: count('error'),
      },
    };
    writeFileSync(join(dir, `report-${stamp}.json`), JSON.stringify(report, null, 2));
    console.log(`  ${count('pass')}/${results.length} pass  ${layout.padEnd(12)} ${suite}`);
    if (count('pass') < results.length) failed = true;
  }
  process.exitCode = failed ? 1 : 0;
}

async function runCase(url, simulation, runIndex) {
  const started = Date.now();
  const base = {
    simulation,
    runIndex,
    assertionResults: [],
    conversation: { turns: [], durationMs: 0, endedBy: 'error' },
  };
  if (!simulation.userMessage) {
    return { ...base, outcome: 'error', error: 'Only cases with userMessage are supported.' };
  }
  // A fresh browser per case: no storage (such as react-admin's saved list
  // filters) carries over, and an occasional headless Chrome crash only
  // costs the case it happens in.
  const browser = await puppeteer.launch({
    browser: 'chrome',
    channel: chromeChannel,
    headless: true,
    args: ['--enable-features=WebMCP', '--no-sandbox'],
  });
  let crash;
  browser.on('disconnected', () => (crash ??= 'Chrome disconnected during the case.'));
  try {
    const page = await browser.newPage();
    page.on('error', (error) => (crash ??= `The page crashed: ${error.message}`));
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 60_000 });
    await settleTools(page);
    if (pageTools(page).length === 0) throw new Error(`No WebMCP tools on ${url}`);

    for (const call of simulation.setup ?? []) {
      const result = await callPageTool(page, call.functionName, call.arguments);
      if (!result.ok) throw new Error(`Setup call ${call.functionName} failed: ${result.text}`);
      await settleTools(page);
    }

    const bridge = await startBridge(page);
    let agent;
    try {
      agent = await runAgent(
        simulation.userMessage,
        bridge.url,
        simulation.maxDurationMs ?? DEFAULT_MAX_DURATION_MS,
      );
    } finally {
      await bridge.close();
    }
    await settleTools(page);

    const assertionResults = await checkAssertions(page, simulation.assertions ?? []);
    const conversation = {
      turns: [
        {
          index: 1,
          userMessage: simulation.userMessage,
          agentText: agent.text,
          steps: agent.steps,
        },
      ],
      turnsUsed: 1,
      durationMs: Date.now() - started,
      endedBy: agent.endedBy,
      toolListChanges: bridge.changes(),
    };
    const extra = { usage: agent.usage, costUsd: agent.costUsd };
    if (agent.error) {
      return {
        ...base,
        ...extra,
        outcome: 'error',
        error: agent.error,
        assertionResults,
        conversation,
      };
    }
    if (!assertionResults.every((item) => item.outcome === 'pass')) {
      return { ...base, ...extra, outcome: 'fail', assertionResults, conversation };
    }
    if (!simulation.successCriteria) {
      return { ...base, ...extra, outcome: 'pass', assertionResults, conversation };
    }
    const verdict = await judge(simulation, agent);
    return {
      ...base,
      ...extra,
      outcome: verdict.error ? 'error' : verdict.passed ? 'pass' : 'fail',
      ...(verdict.error ? { error: verdict.error } : {}),
      verdict,
      assertionResults,
      conversation,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ...base, outcome: 'error', error: crash ? `${crash} (${message})` : message };
  } finally {
    await browser.close().catch(() => {});
  }
}

function pageTools(page) {
  return page.webmcp.tools() ?? [];
}

function toolsSignature(page) {
  return pageTools(page)
    .map((tool) => `${tool.name}:${JSON.stringify(tool.inputSchema ?? {})}`)
    .sort()
    .join('\n');
}

/** Waits until the page's tool list has stopped changing (at most 3 s). */
async function settleTools(page, { quietMs = 300, timeoutMs = 3000 } = {}) {
  const start = Date.now();
  let last = toolsSignature(page);
  let lastChange = Date.now();
  while (Date.now() - start < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const now = toolsSignature(page);
    if (now !== last) {
      last = now;
      lastChange = Date.now();
    } else if (now !== '' && Date.now() - lastChange >= quietMs) {
      return;
    }
  }
}

async function callPageTool(page, name, args) {
  const tool = pageTools(page).find((item) => item.name === name);
  if (!tool) return { ok: false, text: `No tool named ${name} is available on this page.` };
  try {
    const response = await tool.execute(args ?? {});
    if (response.status === 'Completed') {
      const output = response.output;
      return { ok: true, text: typeof output === 'string' ? output : JSON.stringify(output) };
    }
    return { ok: false, text: response.errorText || `The tool failed (${response.status}).` };
  } catch (error) {
    return { ok: false, text: error instanceof Error ? error.message : String(error) };
  }
}

/** Serves the page's WebMCP tools as an MCP server on 127.0.0.1. */
async function startBridge(page) {
  const server = new Server(
    { name: SERVER_NAME, version: '0.0.0' },
    { capabilities: { tools: { listChanged: true } } },
  );
  let known = toolsSignature(page);
  let changes = 0;

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: pageTools(page).map((tool) => ({
      name: tool.name,
      description: tool.description ?? '',
      inputSchema: tool.inputSchema ?? { type: 'object' },
      ...(tool.annotations ? { annotations: tool.annotations } : {}),
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const result = await callPageTool(page, request.params.name, request.params.arguments);
    // A call can navigate or render a view that registers other tools.
    await settleTools(page);
    const now = toolsSignature(page);
    if (now !== known) {
      known = now;
      changes++;
      await server.sendToolListChanged().catch(() => {});
    }
    return { content: [{ type: 'text', text: result.text }], isError: !result.ok };
  });

  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
  await server.connect(transport);
  const http = createServer((request, response) => {
    void (async () => {
      let body;
      if (request.method === 'POST') {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const text = Buffer.concat(chunks).toString('utf8');
        body = text ? JSON.parse(text) : undefined;
      }
      await transport.handleRequest(request, response, body);
    })().catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
  const { port } = http.address();
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    changes: () => changes,
    close: async () => {
      await transport.close().catch(() => {});
      await server.close().catch(() => {});
      http.closeAllConnections();
      await new Promise((resolve) => http.close(resolve));
    },
  };
}

/** Runs `claude -p` with the page's tools and returns its steps and reply. */
async function runAgent(message, mcpUrl, timeoutMs) {
  const mcpConfig = JSON.stringify({
    mcpServers: { [SERVER_NAME]: { type: 'http', url: mcpUrl } },
  });
  const args = [
    '-p',
    message,
    '--model',
    model,
    ...ISOLATION,
    '--mcp-config',
    mcpConfig,
    '--allowedTools',
    `mcp__${SERVER_NAME}`,
    '--system-prompt',
    AGENT_PROMPT,
    '--output-format',
    'stream-json',
    '--verbose',
  ];
  const { lines, timedOut, code, stderr } = await runClaude(args, timeoutMs);

  const steps = [];
  const byMessageId = new Map();
  const byToolUseId = new Map();
  let result;
  for (const event of lines) {
    if (event.type === 'assistant') {
      const id = event.message?.id ?? randomUUID();
      let step = byMessageId.get(id);
      if (!step) {
        step = { text: '', toolCalls: [], toolResults: [] };
        byMessageId.set(id, step);
        steps.push(step);
      }
      for (const block of event.message?.content ?? []) {
        if (block.type === 'text') step.text += block.text;
        if (block.type === 'tool_use') {
          const call = {
            toolCallId: block.id,
            toolName: block.name.replace(TOOL_PREFIX, ''),
            input: block.input,
          };
          step.toolCalls.push(call);
          byToolUseId.set(block.id, { step, call });
        }
      }
    } else if (event.type === 'user') {
      for (const block of event.message?.content ?? []) {
        if (block.type !== 'tool_result') continue;
        const owner = byToolUseId.get(block.tool_use_id);
        if (!owner) continue;
        const text = Array.isArray(block.content)
          ? block.content.map((part) => part.text ?? '').join('')
          : String(block.content ?? '');
        owner.step.toolResults.push({
          toolCallId: block.tool_use_id,
          toolName: owner.call.toolName,
          output: parseJson(text),
          ...(block.is_error ? { isError: true } : {}),
        });
      }
    } else if (event.type === 'result') {
      result = event;
    }
  }

  const error = timedOut
    ? `The agent did not finish within ${timeoutMs} ms.`
    : !result || result.is_error
      ? `claude exited with code ${code}: ${(result?.result ?? stderr).slice(0, 500)}`
      : undefined;
  if (options.verbose) {
    for (const step of steps) {
      for (const call of step.toolCalls)
        console.log(`    → ${call.toolName} ${JSON.stringify(call.input)}`);
      if (step.text) console.log(`    agent: ${step.text.slice(0, 300)}`);
    }
  }
  return {
    text: result?.result ?? steps.map((step) => step.text).join('\n'),
    steps,
    usage: result?.usage,
    costUsd: result?.total_cost_usd,
    endedBy: timedOut ? 'timeout' : 'singleTurn',
    error,
  };
}

/** Asks a second Claude to grade the transcript against the success criteria. */
async function judge(simulation, agent) {
  const calls = agent.steps.flatMap((step) =>
    step.toolCalls.map((call) => {
      const output = step.toolResults.find((item) => item.toolCallId === call.toolCallId)?.output;
      const shown = JSON.stringify(output ?? null);
      return `- ${call.toolName}(${JSON.stringify(call.input)}) returned ${shown.length > 2000 ? `${shown.slice(0, 2000)}…` : shown}`;
    }),
  );
  const prompt = [
    'Grade a browser agent against success criteria, using only the transcript below.',
    '',
    `Success criteria: ${simulation.successCriteria}`,
    '',
    `User: ${simulation.userMessage}`,
    '',
    'Tool calls the agent made, in order:',
    calls.length > 0 ? calls.join('\n') : '(none)',
    '',
    `Agent's final reply: ${agent.text || '(nothing)'}`,
    '',
    'Decide whether every part of the criteria is met. Quote the evidence you relied on.',
  ].join('\n');
  const args = [
    '-p',
    prompt,
    '--model',
    judgeModel,
    ...ISOLATION,
    '--mcp-config',
    '{"mcpServers":{}}',
    '--system-prompt',
    'You are a strict, fair evaluator of AI agent transcripts.',
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(VERDICT_SCHEMA),
  ];
  const { lines, timedOut, stderr } = await runClaude(args, JUDGE_TIMEOUT_MS);
  const result = lines.find((line) => line.type === 'result');
  const verdict = result?.structured_output ?? parseJson(result?.result ?? '');
  if (timedOut || !verdict || typeof verdict.passed !== 'boolean') {
    return {
      passed: false,
      reasoning: '',
      evidence: [],
      error: timedOut
        ? 'The judge timed out.'
        : `The judge gave no verdict: ${(result?.result ?? stderr).slice(0, 300)}`,
    };
  }
  return verdict;
}

/** Runs claude in an empty temporary directory and collects its JSON output lines. */
function runClaude(args, timeoutMs) {
  const cwd = mkdtempSync(join(tmpdir(), 'ra-webmcp-evals-'));
  return new Promise((resolve) => {
    const child = spawn('claude', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeoutMs);
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (code) => {
      clearTimeout(timer);
      rmSync(cwd, { recursive: true, force: true });
      const lines = stdout
        .split('\n')
        .filter(Boolean)
        .map(parseJson)
        .filter((line) => line && typeof line === 'object');
      resolve({ lines, timedOut, code, stderr });
    });
  });
}

/** Evaluates webmcp-evals-style DOM assertions against the final page. */
async function checkAssertions(page, assertions) {
  const actuals = await page.evaluate(
    (items) =>
      items.map(({ selector, expect }) => {
        const elements = document.querySelectorAll(selector);
        const first = elements[0];
        if ('exists' in expect) return elements.length > 0;
        if ('count' in expect) return elements.length;
        if ('text' in expect) return first ? (first.textContent ?? '').trim() : null;
        return first ? first.getAttribute(expect.attribute.name) : null;
      }),
    assertions,
  );
  return assertions.map((assertion, index) => {
    const { expect } = assertion;
    const expected =
      'exists' in expect
        ? expect.exists
        : 'count' in expect
          ? expect.count
          : 'text' in expect
            ? expect.text
            : expect.attribute.value;
    const actual = actuals[index];
    return { assertion, outcome: matches(expected, actual) ? 'pass' : 'fail', expected, actual };
  });
}

function matches(expected, actual) {
  const isMatcher =
    expected !== null &&
    typeof expected === 'object' &&
    Object.keys(expected).length > 0 &&
    Object.keys(expected).every((key) => key.startsWith('$'));
  if (!isMatcher) return expected === actual;
  return Object.entries(expected).every(([operator, operand]) => {
    switch (operator) {
      case '$any':
        return actual !== undefined && actual !== null;
      case '$contains':
        return typeof actual === 'string' && actual.includes(operand);
      case '$pattern':
        return typeof actual === 'string' && new RegExp(operand).test(actual);
      case '$gt':
        return typeof actual === 'number' && actual > operand;
      case '$gte':
        return typeof actual === 'number' && actual >= operand;
      case '$lt':
        return typeof actual === 'number' && actual < operand;
      case '$lte':
        return typeof actual === 'number' && actual <= operand;
      case '$type':
        return (
          (Array.isArray(actual) ? 'array' : actual === null ? 'null' : typeof actual) === operand
        );
      default:
        return false;
    }
  });
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
