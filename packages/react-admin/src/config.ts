import {
  createSensitiveFieldMatcher,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_ROWS,
  toolNameSegment,
  type JsonSchema,
  type OnToolCall,
  type SensitiveFieldsOption,
} from '@ra-webmcp/core';

/** Per-resource agent settings. */
export interface AgentResourceConfig {
  /** What the resource holds, for the agent. Included in every tool description. */
  description?: string;
  /** Overrides the resource label (by default react-admin's translated resource name). */
  label?: string;
  /**
   * Write access for agents. `'fill'` lets agents fill forms (`AgentFormTools`)
   * and use custom `kind: 'fill'` tools; `'submit'` will also let them save.
   * Resource tools are read-only either way.
   */
  write?: 'fill' | 'submit';
  /**
   * Custom write tools agents may use for this resource, by tool name: a
   * `useAgentTool` with `kind: 'write'` only registers if its name is listed here.
   */
  actions?: string[];
  /** Only these fields are returned, filtered and sorted on. Default: all inferred fields. */
  fields?: string[];
  /** Extra filter keys for search, as JSON Schemas (for example `{ q2: { type: 'string' } }`). */
  filters?: Record<string, JsonSchema>;
  /**
   * Whether records may contain text written by users or third parties.
   * Default `true`, which sets `untrustedContentHint` on the tools that return
   * records or form values (search, get, open, list tools and form_fill).
   */
  untrustedContent?: boolean;
  /** Overrides `maxRows` for this resource. */
  maxRows?: number;
}

export interface AgentToolsConfig {
  /**
   * Resources exposed to agents. Only resources listed here get tools: `true`
   * uses the defaults, an object configures the resource, and `false`
   * documents that a resource is never exposed.
   */
  resources: Record<string, AgentResourceConfig | boolean>;
  /** Maximum rows per search result. Default 25. */
  maxRows?: number;
  /** Maximum size of a tool result, in bytes of JSON. Default 16 KB. */
  maxBytes?: number;
  /** Fields never returned, filtered or sorted on. Default: `DEFAULT_SENSITIVE_FIELDS` from core. */
  sensitiveFields?: SensitiveFieldsOption;
  /** Receives one event per tool call, with a hash of the input instead of the input. */
  onToolCall?: OnToolCall;
  /** Load `@w3c/webmcp-polyfill` when the browser has no WebMCP. Default `true`. */
  polyfill?: boolean;
  /**
   * Origins allowed to call the tools from other frames. Leave unset to keep
   * tools same-origin, which is the default.
   */
  exposedTo?: string[];
  /**
   * How resource tools are laid out. `'generic'` (the default) registers one
   * `records_search`, `records_get` and `records_open`, each with a `resource`
   * argument. `'per-resource'` registers `{resource}_search`, `{resource}_get`
   * and `{resource}_open` for every resource, with stricter schemas but a
   * longer tool list (about half the agent's input tokens go to tool
   * definitions with five resources).
   */
  toolLayout?: 'generic' | 'per-resource';
}

/** One resource, as AgentTools works with it after normalizing the config. */
export interface ResolvedResourceConfig extends AgentResourceConfig {
  name: string;
  toolPrefix: string;
  maxRows: number;
  untrustedContent: boolean;
}

/** Normalizes the resources config: drops disabled resources, fills defaults. */
export function resolveResources(config: AgentToolsConfig): ResolvedResourceConfig[] {
  const maxRows = config.maxRows ?? DEFAULT_MAX_ROWS;
  const resolved: ResolvedResourceConfig[] = [];
  for (const [name, value] of Object.entries(config.resources)) {
    if (value === false) continue;
    const options: AgentResourceConfig = value === true ? {} : value;
    resolved.push({
      ...options,
      name,
      toolPrefix: toolNameSegment(name),
      maxRows: options.maxRows ?? maxRows,
      untrustedContent: options.untrustedContent ?? true,
    });
  }
  return resolved;
}

export function resolveMaxBytes(config: AgentToolsConfig): number {
  return config.maxBytes ?? DEFAULT_MAX_BYTES;
}

export function resolveSensitiveMatcher(config: AgentToolsConfig): (fieldName: string) => boolean {
  const option = config.sensitiveFields;
  if (typeof option === 'function') return option;
  return createSensitiveFieldMatcher(option);
}

/**
 * A string that changes when the config's data changes, used to decide when
 * to re-register tools. Functions are ignored, so passing a new `onToolCall`
 * on every render doesn't re-register anything; RegExps count by source.
 */
export function configKey(config: AgentToolsConfig): string {
  return JSON.stringify(config, (_key, value: unknown) => {
    if (typeof value === 'function') return undefined;
    if (value instanceof RegExp) return value.toString();
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
          a < b ? -1 : a > b ? 1 : 0,
        ),
      );
    }
    return value;
  });
}
