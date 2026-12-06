import type { WebMCP } from 'webmcp-types';

import type { ModelContext } from './modelContext.js';

/** A registered tool, as the fake model context stores it. */
export interface FakeRegisteredTool {
  name: string;
  title?: string;
  description: string;
  inputSchema?: object;
  outputSchema?: object;
  annotations?: WebMCP.ToolAnnotations;
  exposedTo?: string[];
  execute: WebMCP.ToolExecuteCallback;
}

export interface FakeModelContext extends ModelContext {
  /** Registered tools, by name. */
  readonly tools: ReadonlyMap<string, FakeRegisteredTool>;
  /** Names of the registered tools, sorted. */
  toolNames(): string[];
  /**
   * Calls a registered tool the way a browser agent would: the input and the
   * result go through JSON, and a failing callback rejects with an
   * `OperationError` that hides the callback's own error. Resolves to the
   * parsed result.
   */
  call(name: string, input?: object, options?: { signal?: AbortSignal }): Promise<unknown>;
}

/**
 * Creates an in-memory `document.modelContext` for tests. It follows the
 * WebMCP draft as `@w3c/webmcp-polyfill` 0.2.1 implements it: duplicate and
 * invalid names reject with `InvalidStateError`, aborting the registration
 * signal removes the tool, and `toolchange`, `toolactivated` and `toolcancel`
 * events are dispatched.
 */
export function createFakeModelContext(): FakeModelContext {
  return new FakeModelContextImpl();
}

class FakeModelContextImpl extends EventTarget implements FakeModelContext {
  readonly #tools = new Map<string, FakeRegisteredTool>();

  ontoolchange: ((this: ModelContext, ev: Event) => unknown) | null = null;
  ontoolactivated: ((this: ModelContext, ev: WebMCP.ToolActivatedEvent) => unknown) | null = null;
  ontoolcancel: ((this: ModelContext, ev: WebMCP.ToolCancelEvent) => unknown) | null = null;

  get tools(): ReadonlyMap<string, FakeRegisteredTool> {
    return this.#tools;
  }

  toolNames(): string[] {
    return [...this.#tools.keys()].sort();
  }

  registerTool<
    const TInputSchema extends object = object,
    const TOutputSchema extends object = object,
  >(
    tool: WebMCP.ModelContextToolFromSchema<TInputSchema, TOutputSchema>,
    options: WebMCP.ModelContextRegisterToolOptions = {},
  ): Promise<void> {
    const { name, description } = tool;
    if (this.#tools.has(name)) {
      return Promise.reject(
        new DOMException(`A tool named ${name} is already registered`, 'InvalidStateError'),
      );
    }
    if (!/^[A-Za-z0-9_.-]{1,128}$/.test(name)) {
      return Promise.reject(new DOMException(`Invalid tool name: ${name}`, 'InvalidStateError'));
    }
    if (!description) {
      return Promise.reject(
        new DOMException('A tool description cannot be empty', 'InvalidStateError'),
      );
    }
    const { signal } = options;
    if (signal?.aborted) {
      return Promise.reject(signal.reason as Error);
    }

    const stored: FakeRegisteredTool = {
      name,
      description,
      execute: tool.execute as WebMCP.ToolExecuteCallback,
      ...(tool.title !== undefined ? { title: tool.title } : {}),
      ...(tool.inputSchema !== undefined ? { inputSchema: clone(tool.inputSchema) } : {}),
      ...(tool.outputSchema !== undefined ? { outputSchema: clone(tool.outputSchema) } : {}),
      ...(tool.annotations !== undefined ? { annotations: { ...tool.annotations } } : {}),
      ...(options.exposedTo !== undefined ? { exposedTo: [...options.exposedTo] } : {}),
    };
    this.#tools.set(name, stored);
    signal?.addEventListener(
      'abort',
      () => {
        if (this.#tools.get(name) === stored) {
          this.#tools.delete(name);
          this.#emit(new Event('toolchange'));
        }
      },
      { once: true },
    );
    this.#emit(new Event('toolchange'));
    return Promise.resolve();
  }

  waitForToolsUntil(promise: Promise<unknown>): void {
    promise.catch(() => undefined);
  }

  getTools(): Promise<WebMCP.Tool[]> {
    return Promise.resolve(
      [...this.#tools.values()].map((tool) => ({
        name: tool.name,
        title: tool.title ?? '',
        description: tool.description,
        inputSchema: tool.inputSchema ?? null,
        outputSchema: tool.outputSchema ?? null,
        source: null,
        origin: 'http://localhost',
        annotations: tool.annotations ?? null,
      })),
    );
  }

  async executeTool(
    tool: WebMCP.Tool,
    inputObject: object = {},
    options: WebMCP.ModelContextExecuteToolOptions = {},
  ): Promise<string> {
    const stored = this.#tools.get(tool.name);
    if (!stored) throw new DOMException(`No tool named ${tool.name}`, 'NotFoundError');
    const signal = options.signal ?? new AbortController().signal;
    signal.throwIfAborted();
    const input = clone(inputObject) as Record<string, unknown>;
    this.#emit(Object.assign(new Event('toolactivated'), { toolName: tool.name }));
    let result: unknown;
    try {
      result = await stored.execute(input, { signal });
    } catch {
      if (signal.aborted) {
        this.#emit(Object.assign(new Event('toolcancel'), { toolName: tool.name }));
        throw signal.reason;
      }
      throw new DOMException('The tool failed', 'OperationError');
    }
    const serialized = JSON.stringify(result);
    if (serialized === undefined) throw new DOMException('Result is not JSON', 'OperationError');
    return serialized;
  }

  async call(name: string, input: object = {}, options: { signal?: AbortSignal } = {}) {
    const tool = (await this.getTools()).find((candidate) => candidate.name === name);
    if (!tool) throw new DOMException(`No tool named ${name}`, 'NotFoundError');
    return JSON.parse(await this.executeTool(tool, input, options)) as unknown;
  }

  #emit(event: Event): void {
    this.dispatchEvent(event);
    const handler = (
      this as unknown as Record<string, ((this: ModelContext, ev: Event) => unknown) | null>
    )[`on${event.type}`];
    handler?.call(this, event);
  }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
