import { afterEach, describe, expect, it, vi } from 'vitest';

import { canonicalJson, hashInput, reportToolCall, type ToolCallEvent } from './toolCall.js';

const event: ToolCallEvent = { tool: 't', inputHash: 'h', ok: true, durationMs: 1 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('canonicalJson', () => {
  it('sorts keys at every depth and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: 2 } })).toBe(
      '{"a":{"c":2,"d":[3,{"y":2,"z":1}]},"b":1}',
    );
  });

  it('handles primitives, undefined and bigint', () => {
    expect(canonicalJson(undefined)).toBe('null');
    expect(canonicalJson('x')).toBe('"x"');
    expect(canonicalJson({ n: 1n })).toBe('{"n":"1"}');
  });
});

describe('hashInput', () => {
  it('returns the SHA-256 hex of the canonical JSON', async () => {
    // SHA-256 of '{}'
    expect(await hashInput({})).toBe(
      '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
    );
    expect(await hashInput({ a: 1, b: 2 })).toBe(await hashInput({ b: 2, a: 1 }));
  });

  it('returns "unavailable" without Web Crypto', async () => {
    vi.stubGlobal('crypto', undefined);
    expect(await hashInput({ a: 1 })).toBe('unavailable');
  });
});

describe('reportToolCall', () => {
  it('passes the event to the hook', () => {
    const hook = vi.fn();
    reportToolCall(hook, event);
    expect(hook).toHaveBeenCalledWith(event);
  });

  it('does nothing without a hook', () => {
    expect(() => reportToolCall(undefined, event)).not.toThrow();
  });

  it('reports a throwing hook through reportError, or console.error without it', async () => {
    const reportError = vi.fn();
    vi.stubGlobal('reportError', reportError);
    reportToolCall(() => {
      throw new Error('sync');
    }, event);
    reportToolCall(() => Promise.reject(new Error('async')), event);
    await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(2));

    vi.stubGlobal('reportError', undefined);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    reportToolCall(() => {
      throw new Error('sync');
    }, event);
    expect(consoleError).toHaveBeenCalledTimes(1);
  });
});
