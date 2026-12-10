import { ToolError, type ToolCallEvent } from '@ra-webmcp/core';
import type { FakeModelContext } from '@ra-webmcp/core/testing';
import { cleanup, waitFor } from '@testing-library/react';
import type { ResourceDefinitions } from 'ra-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentTools } from './AgentTools.js';
import type { AgentToolsConfig } from './config.js';
import {
  createFakeAuthProvider,
  createFakeDataProvider,
  installFakeModelContext,
  removeModelContext,
  renderInAdmin,
  settle,
  type AccessRule,
} from './testUtils.js';
import { useAgentTool, type AgentToolOptions } from './useAgentTool.js';

const definitions: ResourceDefinitions = {
  invoices: { name: 'invoices', hasList: true },
  orders: { name: 'orders', hasList: true },
};

const config: AgentToolsConfig = {
  resources: {
    invoices: { write: 'fill', actions: ['invoices_send_reminder'] },
    orders: true,
  },
};

type ReminderInput = { invoiceId: string };

const reminderTool = (
  execute: AgentToolOptions<ReminderInput>['execute'],
): AgentToolOptions<ReminderInput> => ({
  name: 'invoices_send_reminder',
  description: 'Email a payment reminder for an overdue invoice',
  inputSchema: {
    type: 'object',
    properties: { invoiceId: { type: 'string', minLength: 1 } },
    required: ['invoiceId'],
    additionalProperties: false,
  },
  kind: 'write',
  consequential: true,
  access: { action: 'remind', resource: 'invoices' },
  execute,
});

const Tool = <T,>({ options }: { options: AgentToolOptions<T> }) => {
  useAgentTool(options);
  return null;
};

let modelContext: FakeModelContext;

beforeEach(() => {
  modelContext = installFakeModelContext();
});

afterEach(() => {
  cleanup();
  removeModelContext();
});

function setup<T>(
  options: AgentToolOptions<T>,
  setupOptions: { config?: AgentToolsConfig | null; rule?: AccessRule } = {},
) {
  const data = createFakeDataProvider({ invoices: [], orders: [] });
  const auth = createFakeAuthProvider(setupOptions.rule);
  const view = (tool: AgentToolOptions<T> | null, next: AgentToolsConfig | null | undefined) => (
    <>
      {next ? <AgentTools config={next} /> : null}
      {tool ? <Tool options={tool} /> : null}
    </>
  );
  const initialConfig = setupOptions.config === undefined ? config : setupOptions.config;
  const harness = renderInAdmin(view(options, initialConfig), {
    dataProvider: data.dataProvider,
    authProvider: auth.authProvider,
    definitions,
  });
  return {
    ...auth,
    ...harness,
    rerenderTool: (tool: AgentToolOptions<T> | null, next: AgentToolsConfig | null = config) =>
      harness.rerenderWith(view(tool, next)),
  };
}

async function registered(name: string) {
  await waitFor(() => expect(modelContext.toolNames()).toContain(name));
}

async function notRegistered(name: string) {
  await waitFor(() => expect(modelContext.toolNames()).toContain('records_search'));
  await settle();
  expect(modelContext.toolNames()).not.toContain(name);
}

describe('useAgentTool: registration gating', () => {
  it('registers a write tool listed in the resource actions', async () => {
    const { canAccess } = setup(reminderTool(() => ({ sent: true })));
    await registered('invoices_send_reminder');
    expect(canAccess).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'remind', resource: 'invoices' }),
    );
  });

  it('registers no write tool that the resource actions do not list', async () => {
    setup(
      reminderTool(() => null),
      { config: { resources: { invoices: { write: 'submit' }, orders: true } } },
    );
    await notRegistered('invoices_send_reminder');
  });

  it('registers no tool for a resource missing from the allowlist or set to false', async () => {
    setup(
      reminderTool(() => null),
      { config: { resources: { invoices: false, orders: true } } },
    );
    await notRegistered('invoices_send_reminder');
  });

  it('registers nothing without an AgentTools config', async () => {
    setup(
      reminderTool(() => null),
      { config: null },
    );
    await settle(60);
    expect(modelContext.toolNames()).toEqual([]);
  });

  it('registers nothing when canAccess refuses the action', async () => {
    const { canAccess } = setup(
      reminderTool(() => null),
      { rule: ({ action }) => action !== 'remind' },
    );
    await waitFor(() =>
      expect(canAccess).toHaveBeenCalledWith(expect.objectContaining({ action: 'remind' })),
    );
    await notRegistered('invoices_send_reminder');
  });

  it('needs write: fill for a fill tool, and only a listed resource for a read tool', async () => {
    const fill: AgentToolOptions = {
      name: 'orders_prefill',
      description: 'Prefill',
      kind: 'fill',
      access: { action: 'edit', resource: 'orders' },
      execute: () => null,
    };
    const read: AgentToolOptions = {
      name: 'orders_stats',
      description: 'Order statistics',
      kind: 'read',
      access: { action: 'list', resource: 'orders' },
      execute: () => ({ count: 3 }),
    };
    setup(fill);
    await notRegistered('orders_prefill');
    cleanup();
    modelContext = installFakeModelContext();
    setup(read);
    await registered('orders_stats');
  });

  it('does not register when enabled is false', async () => {
    setup({ ...reminderTool(() => null), enabled: false });
    await notRegistered('invoices_send_reminder');
  });

  it('reports an invalid tool name instead of throwing', async () => {
    const reportError = vi.fn();
    vi.stubGlobal('reportError', reportError);
    setup({
      name: 'order stats!',
      description: 'Order statistics',
      kind: 'read',
      access: { action: 'list', resource: 'orders' },
      execute: () => null,
    });
    await waitFor(() => expect(reportError).toHaveBeenCalledWith(expect.any(TypeError)));
    vi.unstubAllGlobals();
  });
});

describe('useAgentTool: annotations and schema', () => {
  it('sets hints from kind and consequential, and an empty schema by default', async () => {
    setup({
      name: 'orders_stats',
      description: 'Order statistics',
      kind: 'read',
      untrustedContent: true,
      access: { action: 'list', resource: 'orders' },
      execute: () => null,
    });
    await registered('orders_stats');
    expect(modelContext.tools.get('orders_stats')?.annotations).toMatchObject({
      readOnlyHint: true,
      untrustedContentHint: true,
    });
    expect(modelContext.tools.get('orders_stats')?.inputSchema).toEqual({
      type: 'object',
      properties: {},
      additionalProperties: false,
    });
  });

  it('defaults untrustedContent to the resource setting, which defaults to true', async () => {
    const statsTool: AgentToolOptions = {
      name: 'orders_stats',
      description: 'Order statistics',
      kind: 'read',
      access: { action: 'list', resource: 'orders' },
      execute: () => null,
    };
    const { rerenderTool } = setup(statsTool);
    await registered('orders_stats');
    expect(modelContext.tools.get('orders_stats')?.annotations).toEqual({
      readOnlyHint: true,
      untrustedContentHint: true,
    });

    rerenderTool(statsTool, { resources: { orders: { untrustedContent: false } } });
    await waitFor(() =>
      expect(modelContext.tools.get('orders_stats')?.annotations).toEqual({ readOnlyHint: true }),
    );
  });

  it('lets the tool turn the untrusted-content hint off', async () => {
    setup({
      name: 'orders_stats',
      description: 'Order statistics',
      kind: 'read',
      untrustedContent: false,
      access: { action: 'list', resource: 'orders' },
      execute: () => null,
    });
    await registered('orders_stats');
    expect(modelContext.tools.get('orders_stats')?.annotations).toEqual({ readOnlyHint: true });
  });

  it('marks a consequential write tool', async () => {
    setup(reminderTool(() => null));
    await registered('invoices_send_reminder');
    const annotations = modelContext.tools.get('invoices_send_reminder')?.annotations;
    expect(annotations?.consequentialHint).toBe(true);
    expect(annotations?.readOnlyHint).toBeUndefined();
    expect(modelContext.tools.get('invoices_send_reminder')?.exposedTo).toBeUndefined();
  });
});

describe('useAgentTool: calls', () => {
  it('runs execute on validated input and returns its result without sensitive fields', async () => {
    const execute = vi.fn(({ invoiceId }: ReminderInput, _context: { signal: AbortSignal }) => ({
      sent: true,
      invoiceId,
      api_key: 'k-1',
    }));
    setup(reminderTool(execute));
    await registered('invoices_send_reminder');
    await expect(
      modelContext.call('invoices_send_reminder', { invoiceId: 'inv-1' }),
    ).resolves.toEqual({
      sent: true,
      invoiceId: 'inv-1',
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.[0]).toEqual({ invoiceId: 'inv-1' });
    expect(execute.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('rejects invalid input without running execute', async () => {
    const execute = vi.fn();
    setup(reminderTool(execute));
    await registered('invoices_send_reminder');
    await expect(
      modelContext.call('invoices_send_reminder', { invoiceId: '' }),
    ).resolves.toMatchObject({
      error: { code: 'invalid_input' },
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it('returns a ToolError from execute to the agent', async () => {
    setup(
      reminderTool(() => {
        throw new ToolError('not_found', 'No such invoice.');
      }),
    );
    await registered('invoices_send_reminder');
    await expect(
      modelContext.call('invoices_send_reminder', { invoiceId: 'nope' }),
    ).resolves.toEqual({
      error: { code: 'not_found', message: 'No such invoice.' },
    });
  });

  it('uses the latest execute without re-registering', async () => {
    const first = vi.fn(() => 'first');
    const second = vi.fn(() => 'second');
    const { rerenderTool } = setup(reminderTool(first));
    await registered('invoices_send_reminder');
    const before = modelContext.tools.get('invoices_send_reminder');
    rerenderTool(reminderTool(second));
    await settle();
    expect(modelContext.tools.get('invoices_send_reminder')).toBe(before);
    await expect(modelContext.call('invoices_send_reminder', { invoiceId: 'a' })).resolves.toBe(
      'second',
    );
    expect(first).not.toHaveBeenCalled();
  });

  it('reports calls to onToolCall without the raw input', async () => {
    const events: ToolCallEvent[] = [];
    setup(
      reminderTool(() => null),
      {
        config: { ...config, onToolCall: (event) => void events.push(event) },
      },
    );
    await registered('invoices_send_reminder');
    await modelContext.call('invoices_send_reminder', { invoiceId: 'secret-invoice' });
    expect(events).toEqual([
      expect.objectContaining({ tool: 'invoices_send_reminder', resource: 'invoices', ok: true }),
    ]);
    expect(JSON.stringify(events)).not.toContain('secret-invoice');
  });
});

describe('useAgentTool: permission denial', () => {
  it('refuses calls once canAccess refuses, without running execute', async () => {
    const execute = vi.fn();
    const { setRule } = setup(reminderTool(execute));
    await registered('invoices_send_reminder');
    setRule(({ action }) => action !== 'remind');
    await expect(
      modelContext.call('invoices_send_reminder', { invoiceId: 'inv-1' }),
    ).resolves.toMatchObject({
      error: { code: 'forbidden' },
    });
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('useAgentTool: output caps', () => {
  it('refuses a result larger than maxBytes', async () => {
    setup(
      reminderTool(() => ({ text: 'x'.repeat(500) })),
      { config: { ...config, maxBytes: 200 } },
    );
    await registered('invoices_send_reminder');
    await expect(
      modelContext.call('invoices_send_reminder', { invoiceId: 'a' }),
    ).resolves.toMatchObject({
      error: { code: 'result_too_large' },
    });
  });
});

describe('useAgentTool: lifecycle', () => {
  it('unregisters on unmount', async () => {
    const { rerenderTool } = setup(reminderTool(() => null));
    await registered('invoices_send_reminder');
    rerenderTool(null);
    await waitFor(() => expect(modelContext.toolNames()).not.toContain('invoices_send_reminder'));
  });

  it('re-registers when the description changes, and unregisters when the config drops the action', async () => {
    const { rerenderTool } = setup(reminderTool(() => null));
    await registered('invoices_send_reminder');
    rerenderTool({ ...reminderTool(() => null), description: 'Send a reminder email' });
    await waitFor(() =>
      expect(modelContext.tools.get('invoices_send_reminder')?.description).toBe(
        'Send a reminder email',
      ),
    );
    rerenderTool(
      reminderTool(() => null),
      { resources: { invoices: true, orders: true } },
    );
    await waitFor(() => expect(modelContext.toolNames()).not.toContain('invoices_send_reminder'));
  });
});
