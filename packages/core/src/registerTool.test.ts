import { describe, expect, it, vi } from 'vitest';

import { ToolError } from './errors.js';
import type { JsonSchema } from './jsonSchema.js';
import { registerTool, type ToolDefinition } from './registerTool.js';
import { createFakeModelContext } from './testing.js';
import type { ToolCallEvent } from './toolCall.js';

const inputSchema: JsonSchema = {
  type: 'object',
  properties: { id: { type: 'integer', minimum: 1 } },
  required: ['id'],
  additionalProperties: false,
};

function echoTool(overrides: Partial<ToolDefinition<{ id: number }>> = {}) {
  return {
    name: 'orders_get',
    description: 'Fetch one order by id.',
    inputSchema,
    execute: ({ id }: { id: number }) => ({ data: { id } }),
    ...overrides,
  } satisfies ToolDefinition<{ id: number }>;
}

describe('registerTool', () => {
  it('registers the tool with its metadata', async () => {
    const context = createFakeModelContext();
    const unregister = registerTool(context, {
      ...echoTool(),
      title: 'Get order',
      annotations: { readOnlyHint: true },
    });
    await unregister.ready;

    const tool = context.tools.get('orders_get');
    expect(tool).toMatchObject({
      name: 'orders_get',
      title: 'Get order',
      description: 'Fetch one order by id.',
      inputSchema,
      annotations: { readOnlyHint: true },
    });
  });

  it('unregisters by aborting, and tolerates repeated calls', async () => {
    const context = createFakeModelContext();
    const onChange = vi.fn();
    context.addEventListener('toolchange', onChange);

    const unregister = registerTool(context, echoTool());
    await unregister.ready;
    expect(context.toolNames()).toEqual(['orders_get']);

    unregister();
    unregister();
    expect(context.toolNames()).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('unregisters when an outer signal aborts', async () => {
    const context = createFakeModelContext();
    const outer = new AbortController();
    const unregister = registerTool(context, echoTool(), { signal: outer.signal });
    await unregister.ready;

    outer.abort();
    expect(context.toolNames()).toEqual([]);
  });

  it('does not register when the outer signal is already aborted', async () => {
    const context = createFakeModelContext();
    const unregister = registerTool(context, echoTool(), { signal: AbortSignal.abort() });
    await unregister.ready;
    expect(context.toolNames()).toEqual([]);
  });

  it('allows re-registering the same name after unregistering', async () => {
    const context = createFakeModelContext();
    registerTool(context, echoTool())();
    await registerTool(context, echoTool()).ready;
    expect(context.toolNames()).toEqual(['orders_get']);
  });

  it('exposes a registration failure through ready, without an unhandled rejection', async () => {
    const context = createFakeModelContext();
    await registerTool(context, echoTool()).ready;
    const duplicate = registerTool(context, echoTool());
    await expect(duplicate.ready).rejects.toMatchObject({ name: 'InvalidStateError' });
  });

  it('throws synchronously on an invalid name', () => {
    const context = createFakeModelContext();
    expect(() => registerTool(context, echoTool({ name: 'orders search' }))).toThrow(TypeError);
    expect(() => registerTool(context, echoTool({ name: '' }))).toThrow(TypeError);
    expect(() => registerTool(context, echoTool({ name: 'a'.repeat(129) }))).toThrow(TypeError);
  });

  it('throws synchronously on an input schema it cannot validate', () => {
    const context = createFakeModelContext();
    const schema = { type: 'object', patternProperties: { '^x': {} } } as JsonSchema;
    expect(() => registerTool(context, echoTool({ inputSchema: schema }))).toThrow(TypeError);
    expect(context.toolNames()).toEqual([]);
  });

  it('never passes exposedTo unless asked', async () => {
    const context = createFakeModelContext();
    const spy = vi.spyOn(context, 'registerTool');
    await registerTool(context, echoTool()).ready;
    expect(spy.mock.calls[0]?.[1]).not.toHaveProperty('exposedTo');

    await registerTool(context, echoTool({ name: 'orders_other' }), { exposedTo: [] }).ready;
    expect(spy.mock.calls[1]?.[1]).not.toHaveProperty('exposedTo');

    await registerTool(context, echoTool({ name: 'orders_x' }), {
      exposedTo: ['https://partner.example'],
    }).ready;
    expect(spy.mock.calls[2]?.[1]).toMatchObject({ exposedTo: ['https://partner.example'] });
  });

  describe('execution', () => {
    it('runs execute on valid input and returns its result', async () => {
      const context = createFakeModelContext();
      await registerTool(context, echoTool()).ready;
      await expect(context.call('orders_get', { id: 7 })).resolves.toEqual({ data: { id: 7 } });
    });

    it('rejects invalid input with an invalid_input error result, without running execute', async () => {
      const context = createFakeModelContext();
      const execute = vi.fn();
      await registerTool(context, echoTool({ execute })).ready;

      const result = await context.call('orders_get', { id: 'seven', extra: true });
      expect(result).toEqual({
        error: {
          code: 'invalid_input',
          message: 'Invalid input: /id: must be integer; /extra: is not an allowed property',
        },
      });
      expect(execute).not.toHaveBeenCalled();
    });

    it('re-checks access on every call and refuses with forbidden', async () => {
      const context = createFakeModelContext();
      const execute = vi.fn(() => ({ ok: true }));
      let allowed = true;
      const checkAccess = vi.fn(() => Promise.resolve(allowed));
      await registerTool(context, echoTool({ execute }), { checkAccess }).ready;

      await expect(context.call('orders_get', { id: 1 })).resolves.toEqual({ ok: true });
      allowed = false;
      await expect(context.call('orders_get', { id: 1 })).resolves.toEqual({
        error: { code: 'forbidden', message: 'The current user is not allowed to do this.' },
      });
      expect(checkAccess).toHaveBeenCalledTimes(2);
      expect(execute).toHaveBeenCalledTimes(1);
    });

    it('refuses with unavailable when the access check fails, and reports it', async () => {
      const context = createFakeModelContext();
      const execute = vi.fn(() => ({ ok: true }));
      const events: ToolCallEvent[] = [];
      const checkAccess = () => Promise.reject(new Error('network down: secret detail'));
      await registerTool(context, echoTool({ execute }), {
        checkAccess,
        onToolCall: (event) => void events.push(event),
      }).ready;

      await expect(context.call('orders_get', { id: 1 })).resolves.toEqual({
        error: {
          code: 'unavailable',
          message: "The current user's permissions could not be checked; nothing was done.",
        },
      });
      expect(execute).not.toHaveBeenCalled();
      await vi.waitFor(() =>
        expect(events[0]).toMatchObject({ ok: false, errorCode: 'unavailable' }),
      );
    });

    it('returns a ToolError thrown by execute as an error result', async () => {
      const context = createFakeModelContext();
      await registerTool(
        context,
        echoTool({
          execute: () => {
            throw new ToolError('not_found', 'No order with id 9.');
          },
        }),
      ).ready;
      await expect(context.call('orders_get', { id: 9 })).resolves.toEqual({
        error: { code: 'not_found', message: 'No order with id 9.' },
      });
    });

    it('lets unexpected errors fail the call without leaking their message', async () => {
      const context = createFakeModelContext();
      await registerTool(
        context,
        echoTool({
          execute: () => {
            throw new Error('database password is hunter2');
          },
        }),
      ).ready;
      const failure: unknown = await context.call('orders_get', { id: 1 }).catch((e: unknown) => e);
      expect(failure).toBeInstanceOf(DOMException);
      expect((failure as DOMException).name).toBe('OperationError');
      expect((failure as DOMException).message).not.toContain('hunter2');
    });

    it('passes a signal that aborts when the tool is unregistered mid-call', async () => {
      const context = createFakeModelContext();
      let seen: AbortSignal | undefined;
      let release: () => void = () => undefined;
      const unregister = registerTool(
        context,
        echoTool({
          execute: (_input, { signal }) => {
            seen = signal;
            return new Promise((resolve) => {
              release = () => resolve({ done: true });
            });
          },
        }),
      );
      await unregister.ready;
      const pending = context.call('orders_get', { id: 1 });
      await vi.waitFor(() => expect(seen).toBeDefined());
      unregister();
      expect(seen?.aborted).toBe(true);
      release();
      await pending;
    });

    it('does not run execute when the agent already cancelled', async () => {
      const context = createFakeModelContext();
      const execute = vi.fn();
      await registerTool(context, echoTool({ execute })).ready;
      await expect(
        context.call('orders_get', { id: 1 }, { signal: AbortSignal.abort() }),
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(execute).not.toHaveBeenCalled();
    });
  });

  describe('onToolCall', () => {
    async function callAndCollect(
      tool: ToolDefinition<{ id: number }>,
      input: object,
      options: { checkAccess?: () => boolean } = {},
    ) {
      const context = createFakeModelContext();
      const events: ToolCallEvent[] = [];
      await registerTool(context, tool, {
        ...options,
        resource: 'orders',
        onToolCall: (event) => {
          events.push(event);
        },
      }).ready;
      await context.call(tool.name, input).catch(() => undefined);
      return events;
    }

    it('reports a successful call with a hash of the input and never the raw input', async () => {
      // An id no hash or duration can contain by chance (a durationMs of 14.27 contains "42").
      const events = await callAndCollect(echoTool(), { id: 987654321 });
      expect(events).toHaveLength(1);
      const [event] = events;
      expect(event).toMatchObject({ tool: 'orders_get', resource: 'orders', ok: true });
      expect(event?.inputHash).toMatch(/^[0-9a-f]{64}$/);
      expect(event?.durationMs).toBeGreaterThanOrEqual(0);
      expect(JSON.stringify(event)).not.toContain('987654321');
      expect(Object.keys(event ?? {}).sort()).toEqual(
        ['durationMs', 'inputHash', 'ok', 'resource', 'tool'].sort(),
      );
    });

    it('takes the resource from the input when resource is a function', async () => {
      const context = createFakeModelContext();
      const events: ToolCallEvent[] = [];
      const tool = echoTool({ inputSchema: { type: 'object' } });
      await registerTool(context, tool, {
        resource: (input) => {
          const value = (input as { resource?: unknown }).resource;
          if (value === 'boom') throw new Error('no');
          return typeof value === 'string' ? value : undefined;
        },
        onToolCall: (event) => {
          events.push(event);
        },
      }).ready;
      await context.call(tool.name, { resource: 'customers' });
      await context.call(tool.name, {});
      await context.call(tool.name, { resource: 'boom' });
      expect(events.map((event) => event.resource)).toEqual(['customers', undefined, undefined]);
      expect(events.map((event) => event.ok)).toEqual([true, true, true]);
      expect(Object.keys(events[1] ?? {})).not.toContain('resource');
    });

    it('gives equal inputs the same hash whatever their key order', async () => {
      const tool = echoTool({ inputSchema: { type: 'object' } });
      const [a] = await callAndCollect(tool, { id: 1, b: 2 });
      const [b] = await callAndCollect(tool, { b: 2, id: 1 });
      const [c] = await callAndCollect(tool, { id: 2, b: 2 });
      expect(a?.inputHash).toBe(b?.inputHash);
      expect(a?.inputHash).not.toBe(c?.inputHash);
    });

    it('reports failures with their error code', async () => {
      expect((await callAndCollect(echoTool(), { id: 'x' }))[0]).toMatchObject({
        ok: false,
        errorCode: 'invalid_input',
      });
      expect(
        (await callAndCollect(echoTool(), { id: 1 }, { checkAccess: () => false }))[0],
      ).toMatchObject({ ok: false, errorCode: 'forbidden' });
      const throwing = echoTool({
        execute: () => {
          throw new Error('boom');
        },
      });
      expect((await callAndCollect(throwing, { id: 1 }))[0]).toMatchObject({
        ok: false,
        errorCode: 'error',
      });
    });

    it('keeps the tool working when the hook throws', async () => {
      const context = createFakeModelContext();
      const reportError = vi.fn();
      vi.stubGlobal('reportError', reportError);
      try {
        await registerTool(context, echoTool(), {
          onToolCall: () => {
            throw new Error('audit log down');
          },
        }).ready;
        await registerTool(context, echoTool({ name: 'orders_async' }), {
          onToolCall: () => Promise.reject(new Error('audit log slow and down')),
        }).ready;
        await expect(context.call('orders_get', { id: 3 })).resolves.toEqual({ data: { id: 3 } });
        await expect(context.call('orders_async', { id: 4 })).resolves.toEqual({ data: { id: 4 } });
        await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(2));
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });
});
