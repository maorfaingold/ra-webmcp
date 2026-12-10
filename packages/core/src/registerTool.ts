import { ToolError, type ToolErrorResult } from './errors.js';
import type { ToolAnnotations } from './annotations.js';
import {
  assertSupportedSchema,
  formatIssues,
  validateInput,
  type JsonSchema,
} from './jsonSchema.js';
import type { ModelContext } from './modelContext.js';
import { hashInput, reportToolCall, type OnToolCall, type ToolCallEvent } from './toolCall.js';
import { assertValidToolName } from './toolName.js';

export interface ToolExecuteContext {
  /** Aborted when the agent cancels the call or the tool is unregistered. */
  signal: AbortSignal;
}

/** A tool as ra-webmcp defines it, before it is registered. */
export interface ToolDefinition<TInput = Record<string, unknown>> {
  /** 1 to 128 ASCII letters, digits, `_`, `-` or `.`. */
  name: string;
  title?: string;
  /** Written for an LLM: what the tool does, when to use it, what it returns. */
  description: string;
  /**
   * JSON Schema for the input. The input is validated against it before
   * `execute` runs; a keyword the validator can't check throws at registration.
   */
  inputSchema?: JsonSchema;
  outputSchema?: JsonSchema;
  annotations?: ToolAnnotations;
  /**
   * Runs the tool on validated input. Throw a `ToolError` for expected
   * failures the agent should hear about.
   */
  execute: (input: TInput, context: ToolExecuteContext) => unknown;
}

export interface RegisterToolOptions {
  /**
   * Called before every execution. Return `false` to refuse the call with a
   * `forbidden` error; if it throws, the call is refused with `unavailable`.
   * Use it to re-check permissions at call time.
   */
  checkAccess?: (context: ToolExecuteContext) => boolean | Promise<boolean>;
  /** Receives one event per call, without the raw input. */
  onToolCall?: OnToolCall;
  /**
   * Included in `onToolCall` events: a resource name, or a function that reads
   * it from the call's input (for a tool that serves several resources). A
   * function that throws or returns `undefined` leaves the field out.
   */
  resource?: string | ((input: unknown) => string | undefined);
  /** Also unregisters the tool when this signal aborts. */
  signal?: AbortSignal;
  /**
   * Origins allowed to call the tool from other frames. Leave unset: tools
   * are same-origin only unless the developer explicitly asks otherwise.
   */
  exposedTo?: string[];
}

/** Unregisters the tool. Safe to call more than once. */
export interface Unregister {
  (): void;
  /** Settles when the browser has accepted the registration, or rejects if it refused it. */
  readonly ready: Promise<void>;
}

/**
 * Registers a tool on the model context and returns a function that
 * unregisters it, by aborting the `AbortController` whose signal was passed
 * at registration (WebMCP has no unregister method).
 *
 * The function is returned at once, so it works as a React effect cleanup even
 * while registration is still pending. `unregister.ready` reports whether the
 * browser accepted the tool. Its rejection is marked handled, so ignoring it
 * doesn't raise an unhandled rejection.
 *
 * Every call is wrapped to: validate the input against `inputSchema`; run
 * `checkAccess`; turn a thrown `ToolError` into an `{ error }` result; and
 * report to `onToolCall` with a hash of the input instead of the input.
 */
export function registerTool<TInput = Record<string, unknown>>(
  context: ModelContext,
  tool: ToolDefinition<TInput>,
  options: RegisterToolOptions = {},
): Unregister {
  assertValidToolName(tool.name);
  if (tool.inputSchema) assertSupportedSchema(tool.inputSchema);

  const controller = new AbortController();
  const unregister = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener('abort', unregister, { once: true });
  }

  const execute = async (input: unknown, { signal }: { signal: AbortSignal }) => {
    const callSignal = AbortSignal.any([signal, controller.signal]);
    const startedAt = now();
    // Hash eagerly (canonicalJson runs synchronously), before execute can mutate the input.
    const inputHash = options.onToolCall
      ? hashInput(input).catch(() => 'unavailable')
      : Promise.resolve('');
    const resource = options.onToolCall ? resolveResource(options.resource, input) : undefined;
    const finish = async (ok: boolean, errorCode?: ToolCallEvent['errorCode']) => {
      if (!options.onToolCall) return;
      const event: ToolCallEvent = {
        tool: tool.name,
        ...(resource !== undefined ? { resource } : {}),
        inputHash: await inputHash,
        ok,
        ...(errorCode !== undefined ? { errorCode } : {}),
        durationMs: Math.round((now() - startedAt) * 100) / 100,
      };
      reportToolCall(options.onToolCall, event);
    };

    try {
      callSignal.throwIfAborted();
      if (tool.inputSchema) {
        const issues = validateInput(tool.inputSchema, input);
        if (issues.length > 0) {
          throw new ToolError('invalid_input', `Invalid input: ${formatIssues(issues)}`);
        }
      }
      if (options.checkAccess && !(await runAccessCheck(options.checkAccess, callSignal))) {
        throw new ToolError('forbidden', 'The current user is not allowed to do this.');
      }
      callSignal.throwIfAborted();
      const result: unknown = await tool.execute(input as TInput, { signal: callSignal });
      await finish(true);
      return result;
    } catch (error) {
      if (error instanceof ToolError) {
        await finish(false, error.code);
        const result: ToolErrorResult = { error: { code: error.code, message: error.message } };
        return result;
      }
      await finish(false, callSignal.aborted ? 'aborted' : 'error');
      throw error;
    }
  };

  const registration = {
    name: tool.name,
    ...(tool.title !== undefined ? { title: tool.title } : {}),
    description: tool.description,
    ...(tool.inputSchema !== undefined ? { inputSchema: tool.inputSchema } : {}),
    ...(tool.outputSchema !== undefined ? { outputSchema: tool.outputSchema } : {}),
    ...(tool.annotations !== undefined ? { annotations: tool.annotations } : {}),
    execute,
  };

  const ready = controller.signal.aborted
    ? Promise.resolve()
    : context.registerTool(registration, {
        signal: controller.signal,
        ...(options.exposedTo && options.exposedTo.length > 0
          ? { exposedTo: options.exposedTo }
          : {}),
      });
  ready.catch(() => undefined);

  return Object.assign(unregister, { ready });
}

/**
 * Runs the access check. A check that fails (an auth provider that can't
 * reach its server, say) refuses the call with an `unavailable` error the
 * agent can read, instead of a generic failure; its message isn't passed on.
 */
async function runAccessCheck(
  checkAccess: NonNullable<RegisterToolOptions['checkAccess']>,
  signal: AbortSignal,
): Promise<boolean> {
  try {
    return await checkAccess({ signal });
  } catch (error) {
    if (error instanceof ToolError || signal.aborted) throw error;
    throw new ToolError(
      'unavailable',
      "The current user's permissions could not be checked; nothing was done.",
    );
  }
}

function now(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now();
}

function resolveResource(
  resource: RegisterToolOptions['resource'],
  input: unknown,
): string | undefined {
  if (typeof resource !== 'function') return resource;
  try {
    const value = resource(input);
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}
