// @vitest-environment jsdom
// Runs registerTool against the real @w3c/webmcp-polyfill, to check that the
// fake model context used in unit tests behaves like the real thing.
import { beforeAll, describe, expect, it } from 'vitest';

import { getModelContext } from './modelContext.js';
import { registerTool } from './registerTool.js';

describe('with @w3c/webmcp-polyfill', () => {
  beforeAll(() => {
    // jsdom doesn't implement isSecureContext; real https and localhost pages report true.
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  });

  it('installs the polyfill when needed and runs a tool end to end', async () => {
    expect(window.isSecureContext).toBe(true);
    expect(document.modelContext).toBeUndefined();

    const context = await getModelContext();
    expect(context).toBeDefined();
    expect(context).toBe(document.modelContext);
    if (!context) return;

    const unregister = registerTool(context, {
      name: 'orders_get',
      description: 'Fetch one order by id.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'integer' } },
        required: ['id'],
      },
      annotations: { readOnlyHint: true },
      execute: ({ id }: { id: number }) => ({ data: { id, password: undefined } }),
    });
    await unregister.ready;

    const [tool] = await context.getTools();
    expect(tool).toMatchObject({
      name: 'orders_get',
      annotations: { readOnlyHint: true },
    });
    if (!tool) return;
    expect(JSON.parse(await context.executeTool(tool, { id: 5 }))).toEqual({ data: { id: 5 } });
    expect(JSON.parse(await context.executeTool(tool, { id: 'x' }))).toMatchObject({
      error: { code: 'invalid_input' },
    });

    unregister();
    expect(await context.getTools()).toEqual([]);
    await expect(context.executeTool(tool, { id: 5 })).rejects.toMatchObject({
      name: 'NotFoundError',
    });
  });

  it('rejects a duplicate registration the same way as the fake', async () => {
    const context = await getModelContext();
    if (!context) throw new Error('no context');
    const tool = { name: 'dup', description: 'Duplicate.', execute: () => ({}) };
    const first = registerTool(context, tool);
    await first.ready;
    await expect(registerTool(context, tool).ready).rejects.toMatchObject({
      name: 'InvalidStateError',
    });
    first();
  });
});
