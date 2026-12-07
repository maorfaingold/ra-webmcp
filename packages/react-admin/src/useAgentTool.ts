import {
  byteLength,
  getModelContext,
  registerTool,
  toJsonValue,
  toolAnnotations,
  ToolError,
  type JsonSchema,
  type JsonValue,
} from '@ra-webmcp/core';
import { useAuthProvider, type RaRecord } from 'ra-core';
import { useEffect, useLayoutEffect, useRef } from 'react';

import { resolveMaxBytes, resolveResources, resolveSensitiveMatcher } from './config.js';
import { getAgentConfig, useAgentConfigVersion } from './configStore.js';
import { canAccessWith, reportProblem } from './shared.js';

interface AgentToolBase<TInput> {
  /** 1 to 128 ASCII letters, digits, `_`, `-` or `.`; by convention `{resource}_{verb}`. */
  name: string;
  title?: string;
  /** Written for an LLM: what the tool does, when to use it, what it returns. */
  description: string;
  /**
   * JSON Schema for the input, validated before `execute` runs. Default: no
   * input. With Zod, pass `z.toJSONSchema(schema)`.
   */
  inputSchema?: JsonSchema;
  /**
   * The permission the tool needs, checked with `authProvider.canAccess`
   * before it registers and again before every call. The resource must be
   * listed in the `AgentTools` config.
   */
  access: { action: string; resource: string; record?: RaRecord };
  /**
   * The result may contain text written by users (sets `untrustedContentHint`).
   * Default: the resource's `untrustedContent` setting, which defaults to `true`.
   */
  untrustedContent?: boolean;
  /** Set to `false` to unregister the tool, for example while data loads. Default `true`. */
  enabled?: boolean;
  /**
   * Runs the tool on validated input. The latest function is always used, so
   * an inline closure doesn't re-register the tool. Throw a `ToolError` for
   * failures the agent should hear about. The result is returned as JSON,
   * without sensitive fields, and must fit in the config's `maxBytes`.
   */
  execute: (input: TInput, context: { signal: AbortSignal }) => unknown;
}

/**
 * What the tool does, which sets its risk hints and its opt-in:
 * - `read`, `navigate`: the resource must be listed in the config (`readOnlyHint`).
 * - `fill`: changes inputs on screen; the resource needs `write: 'fill'` or `'submit'`.
 * - `write`: changes data; the config must list the tool's name in the resource's
 *   `actions`. Set `consequential` for creates, deletes and anything irreversible.
 */
export type AgentToolOptions<TInput = Record<string, unknown>> = AgentToolBase<TInput> &
  ({ kind: 'read' | 'navigate' | 'fill' } | { kind: 'write'; consequential: boolean });

const NO_INPUT: JsonSchema = { type: 'object', properties: {}, additionalProperties: false };

/**
 * Registers a custom WebMCP tool for an app action, with the same safety
 * rules as the generated tools: it needs a mounted `<AgentTools>` whose
 * config allows it, it checks `canAccess` before registering and before
 * every call, its input is validated, its result is capped and stripped of
 * sensitive fields, and every call is reported to `onToolCall`.
 *
 * The tool unregisters when the component unmounts. It re-registers when
 * its name, description, schema, kind, access or the config change.
 */
export function useAgentTool<TInput = Record<string, unknown>>(
  options: AgentToolOptions<TInput>,
): void {
  const authProvider = useAuthProvider();
  const configVersion = useAgentConfigVersion();
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });

  const consequential = options.kind === 'write' ? options.consequential : undefined;
  const key = JSON.stringify([
    options.name,
    options.title,
    options.description,
    options.inputSchema,
    options.kind,
    consequential,
    options.untrustedContent,
    options.access.action,
    options.access.resource,
    options.access.record?.id,
    options.enabled !== false,
  ]);

  useEffect(() => {
    const tool = latest.current;
    if (tool.enabled === false) return;
    const config = getAgentConfig();
    if (!config) return; // custom tools need an <AgentTools> config
    const { resource, action } = tool.access;
    const resourceConfig = resolveResources(config).find(
      (candidate) => candidate.name === resource,
    );
    if (!resourceConfig) return; // not in the allowlist
    if (
      tool.kind === 'fill' &&
      resourceConfig.write !== 'fill' &&
      resourceConfig.write !== 'submit'
    ) {
      return;
    }
    if (tool.kind === 'write' && !resourceConfig.actions?.includes(tool.name)) return;

    const controller = new AbortController();
    const { signal } = controller;
    const canAccess = canAccessWith(authProvider);
    const check = (callSignal: AbortSignal) => {
      const record = latest.current.access.record;
      return canAccess({ action, resource, ...(record ? { record } : {}), signal: callSignal });
    };
    const untrusted = tool.untrustedContent ?? resourceConfig.untrustedContent;
    const sensitiveFields = config.sensitiveFields ?? resolveSensitiveMatcher(config);
    const maxBytes = resolveMaxBytes(config);

    const register = async () => {
      const context = await getModelContext(
        config.polyfill === undefined ? {} : { polyfill: config.polyfill },
      );
      if (!context || signal.aborted) return;
      if (!(await check(signal)) || signal.aborted) return;
      const unregister = registerTool<TInput>(
        context,
        {
          name: tool.name,
          ...(tool.title ? { title: tool.title } : {}),
          description: tool.description,
          inputSchema: tool.inputSchema ?? NO_INPUT,
          annotations:
            tool.kind === 'write'
              ? toolAnnotations({
                  kind: 'write',
                  consequential: tool.consequential,
                  untrustedContent: untrusted,
                })
              : toolAnnotations({
                  kind: tool.kind,
                  untrustedContent: untrusted,
                }),
          execute: async (input, { signal: callSignal }) => {
            const result = await latest.current.execute(input, { signal: callSignal });
            const value: JsonValue =
              result === undefined ? null : toJsonValue(result, sensitiveFields);
            if (byteLength(value) > maxBytes) {
              throw new ToolError(
                'result_too_large',
                `The result of ${tool.name} is larger than ${maxBytes} bytes.`,
              );
            }
            return value;
          },
        },
        {
          signal,
          checkAccess: ({ signal: callSignal }) => check(callSignal),
          resource,
          onToolCall: (event) => getAgentConfig()?.onToolCall?.(event),
          ...(config.exposedTo ? { exposedTo: config.exposedTo } : {}),
        },
      );
      unregister.ready.catch((error: unknown) => {
        if (!signal.aborted) reportProblem(error);
      });
    };
    register().catch((error: unknown) => {
      if (!signal.aborted) reportProblem(error);
    });

    return () => controller.abort();
  }, [key, configVersion, authProvider]);
}
