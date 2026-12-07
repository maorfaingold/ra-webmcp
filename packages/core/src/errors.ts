/** Error codes a tool can report back to the agent. */
export type ToolErrorCode =
  | 'invalid_input'
  | 'forbidden'
  | 'not_found'
  | 'unavailable'
  | 'result_too_large'
  /** The page has unsaved changes that the call would throw away. */
  | 'unsaved_changes';

/**
 * An expected failure whose message is safe to show the agent.
 *
 * When a tool's `execute` throws a `ToolError`, the registry returns
 * `{ error: { code, message } }` as the tool result instead of failing the call,
 * so the agent learns what went wrong. Any other error fails the call, and the
 * browser reports a generic error without its message.
 */
export class ToolError extends Error {
  readonly code: ToolErrorCode;

  constructor(code: ToolErrorCode, message: string) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
  }
}

/** The tool result returned for a `ToolError`. */
export interface ToolErrorResult {
  error: { code: ToolErrorCode; message: string };
}

export function isToolError(value: unknown): value is ToolError {
  return value instanceof ToolError;
}
