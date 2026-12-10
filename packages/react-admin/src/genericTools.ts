import {
  ToolError,
  formatIssues,
  validateInput,
  type JsonSchema,
  type ToolDefinition,
} from '@ra-webmcp/core';

import type { PreparedTool } from './resourceTools.js';

/**
 * The default tool layout: turns per-resource tools (`orders_search`,
 * `customers_search`) into one tool per verb with a `resource` argument
 * (`records_search`). The evals in /evals found both layouts equally reliable,
 * and this one about half as costly in agent input tokens.
 */

const VERBS = ['search', 'get', 'open'] as const;
type Verb = (typeof VERBS)[number];

const VERB_SUMMARY: Record<Verb, string> = {
  search: "Search one resource's records in the app's data, with the current user's permissions.",
  get: "Get one full record of a resource by id, with the current user's permissions.",
  open: 'Open a page of a resource in the app, so the user sees it.',
};

export interface ResourceTools {
  resource: string;
  toolPrefix: string;
  tools: PreparedTool[];
}

/** One `records_{verb}` tool per verb that at least one resource has. */
export function combineResourceTools(resources: ResourceTools[]): PreparedTool[] {
  const sorted = [...resources].sort((a, b) =>
    a.resource < b.resource ? -1 : a.resource > b.resource ? 1 : 0,
  );
  const combined: PreparedTool[] = [];
  for (const verb of VERBS) {
    const entries = new Map<string, { prepared: PreparedTool; toolPrefix: string }>();
    for (const { resource, toolPrefix, tools } of sorted) {
      const prepared = tools.find((item) => item.tool.name === `${toolPrefix}_${verb}`);
      if (prepared) entries.set(resource, { prepared, toolPrefix });
    }
    if (entries.size > 0) combined.push(combineVerb(verb, entries));
  }
  return combined;
}

function combineVerb(
  verb: Verb,
  entries: Map<string, { prepared: PreparedTool; toolPrefix: string }>,
): PreparedTool {
  const names = [...entries.keys()];
  const prefixes = new Map([...entries].map(([name, { toolPrefix }]) => [toolPrefix, name]));
  const schemas = [...entries.values()].map(({ prepared }) => prepared.tool.inputSchema ?? {});

  const perResource = [...entries].map(
    ([name, { prepared }]) =>
      `\n- resource "${name}": ${renameTools(prepared.tool.description, prefixes)}`,
  );
  // The combined tool is read-only only if it is for every resource (open can fill forms).
  const annotations = [...entries.values()].map(({ prepared }) => prepared.tool.annotations ?? {});
  const readOnly = annotations.every((item) => item.readOnlyHint === true);
  const untrusted = annotations.some((item) => item.untrustedContentHint === true);

  const tool: ToolDefinition<Record<string, unknown> & { resource: string }> = {
    name: `records_${verb}`,
    title: `${verb[0]!.toUpperCase()}${verb.slice(1)} records`,
    description:
      `${VERB_SUMMARY[verb]} Works for these resources: ${names.join(', ')}. ` +
      `Pass resource, then the arguments that resource takes, as described below.` +
      perResource.join(''),
    inputSchema: mergeSchemas(names, schemas),
    annotations: {
      ...(readOnly ? { readOnlyHint: true } : {}),
      ...(untrusted ? { untrustedContentHint: true } : {}),
    },
    execute: async ({ resource, ...rest }, context) => {
      const entry = entries.get(resource);
      if (!entry) {
        throw new ToolError('invalid_input', `Invalid input: /resource: unknown resource`);
      }
      const { tool: target, checkAccess } = entry.prepared;
      const issues = validateInput(target.inputSchema ?? {}, rest);
      if (issues.length > 0) {
        throw new ToolError('invalid_input', `Invalid input: ${formatIssues(issues)}`);
      }
      if (!(await checkAccess(context))) {
        throw new ToolError('forbidden', 'The current user is not allowed to do this.');
      }
      return target.execute(rest as never, context);
    },
  };
  return {
    tool,
    // execute checks the chosen resource itself, since this check can't see the input.
    checkAccess: () => Promise.resolve(true),
  };
}

/** `orders_get` becomes `records_get with resource "orders"`. */
function renameTools(description: string, prefixes: Map<string, string>): string {
  return description.replace(
    /\b([a-z0-9_]+?)_(search|get|open)\b/g,
    (match, prefix: string, verb) =>
      prefixes.has(prefix) ? `records_${verb} with resource "${prefixes.get(prefix)}"` : match,
  );
}

/**
 * The resources' input schemas as one: a property every resource describes the
 * same way keeps its schema; one that differs keeps only its type, and the
 * resource's own schema checks it in execute.
 */
function mergeSchemas(names: string[], schemas: JsonSchema[]): JsonSchema {
  const properties: Record<string, JsonSchema> = {
    resource: { type: 'string', enum: names, description: 'Which resource' },
  };
  const keys = new Set(schemas.flatMap((schema) => Object.keys(schema.properties ?? {})));
  for (const key of keys) {
    const variants = schemas
      .map((schema) => schema.properties?.[key])
      .filter((variant): variant is JsonSchema => variant !== undefined);
    const json = variants.map((variant) => JSON.stringify(variant));
    if (json.every((item) => item === json[0])) {
      properties[key] = variants[0]!;
    } else {
      const types = new Set(variants.map((variant) => JSON.stringify(variant.type)));
      properties[key] = {
        ...(types.size === 1 && variants[0]!.type !== undefined ? { type: variants[0]!.type } : {}),
        description: 'Depends on the resource: see the description',
      };
    }
  }
  const required = schemas
    .map((schema) => schema.required ?? [])
    .reduce((common, list) => common.filter((key) => list.includes(key)));
  return {
    type: 'object',
    properties,
    required: ['resource', ...required],
    additionalProperties: false,
  };
}
