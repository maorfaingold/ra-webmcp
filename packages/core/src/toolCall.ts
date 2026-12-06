import type { ToolErrorCode } from './errors.js';

/**
 * Reported after every tool call. Never contains the raw input: `inputHash`
 * lets an audit log correlate identical calls without storing what was asked.
 */
export interface ToolCallEvent {
  /** The tool's name. */
  tool: string;
  /** The resource the tool works on, when it has one. */
  resource?: string;
  /** SHA-256 of the canonical JSON input, as hex; `'unavailable'` without Web Crypto. */
  inputHash: string;
  /** Whether the call returned a result (a `ToolError` result counts as not ok). */
  ok: boolean;
  /** The `ToolError` code, or `'error'` for an unexpected failure, or `'aborted'`. */
  errorCode?: ToolErrorCode | 'error' | 'aborted';
  /** Time spent in `execute`, in milliseconds. */
  durationMs: number;
}

export type OnToolCall = (event: ToolCallEvent) => void | Promise<void>;

/**
 * JSON with object keys sorted at every depth, so equal inputs serialize (and
 * hash) the same regardless of key order.
 */
export function canonicalJson(value: unknown): string {
  return (
    JSON.stringify(value, (_key, child: unknown) => {
      if (child !== null && typeof child === 'object' && !Array.isArray(child)) {
        return Object.fromEntries(
          Object.entries(child as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        );
      }
      return typeof child === 'bigint' ? child.toString() : child;
    }) ?? 'null'
  );
}

/**
 * SHA-256 of the input's canonical JSON, as lowercase hex.
 *
 * A hash of a short, guessable input (such as a record id) can be reversed by
 * trying candidates, so treat it as a correlation key, not as anonymization.
 */
export async function hashInput(input: unknown): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return 'unavailable';
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(canonicalJson(input)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Calls `onToolCall` without letting a failing audit hook break the tool. */
export function reportToolCall(onToolCall: OnToolCall | undefined, event: ToolCallEvent): void {
  if (!onToolCall) return;
  try {
    const result = onToolCall(event);
    if (result && typeof result.then === 'function') {
      result.then(undefined, reportHookError);
    }
  } catch (error) {
    reportHookError(error);
  }
}

function reportHookError(error: unknown): void {
  // Surface the bug to developers (window "error" event, console) without
  // failing the tool call.
  if (typeof globalThis.reportError === 'function') globalThis.reportError(error);
  else console.error(error);
}
