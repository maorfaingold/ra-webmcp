import {
  byteLength,
  itemResult,
  listResult,
  toolAnnotations,
  ToolError,
  type JsonSchema,
  type SensitiveFieldsOption,
  type ToolDefinition,
  type ToolExecuteContext,
} from '@ra-webmcp/core';
import type {
  CreatePathParams,
  DataProvider,
  Identifier,
  RaRecord,
  ResourceDefinition,
  SortPayload,
} from 'ra-core';

import type { ResolvedResourceConfig } from './config.js';
import { pickFields, untrustedNote as sharedUntrustedNote } from './shared.js';
import {
  buildFilterSchema,
  describeField,
  inferFields,
  isScalarField,
  type FieldInfo,
} from './fields.js';

/** react-admin actions checked through `authProvider.canAccess`. */
export type PageAction = 'list' | 'show' | 'edit' | 'create';

export type CanAccess = (params: {
  action: string;
  resource: string;
  record?: RaRecord;
  signal?: AbortSignal;
}) => Promise<boolean>;

export interface ResourceToolDeps {
  dataProvider: DataProvider;
  canAccess: CanAccess;
  navigate: (path: string) => void;
  createPath: (params: CreatePathParams) => string;
  /** Whether a form on screen has unsaved changes, which navigating would discard. */
  hasUnsavedChanges: () => boolean;
  /** The path of the page on screen, to tell when the agent opens it again. */
  currentPath: () => string;
}

export interface ResourceToolOptions {
  resource: ResolvedResourceConfig;
  definition: ResourceDefinition;
  /** Plural label, such as "Orders". */
  label: string;
  /** Singular label, such as "Order". */
  singularLabel: string;
  maxBytes: number;
  sensitiveFields: SensitiveFieldsOption;
  isSensitive: (fieldName: string) => boolean;
}

/** A tool ready to register, with the permission check to run before each call. */
export interface PreparedTool {
  tool: ToolDefinition<never>;
  checkAccess: (context: ToolExecuteContext) => Promise<boolean>;
}

const SAMPLE_SIZE = 25;
const DEFAULT_PER_PAGE = 10;
const PAGE_ACTIONS: readonly PageAction[] = ['list', 'show', 'edit', 'create'];

/**
 * Checks what the user may do with a resource, samples records to infer its
 * fields, and returns the resource tools the user is allowed to have:
 * `{resource}_search` (list view and `list` access), `{resource}_get` (show or
 * edit view and access) and `{resource}_open` (any page the user may open).
 */
export async function prepareResourceTools(
  options: ResourceToolOptions,
  deps: ResourceToolDeps,
  signal: AbortSignal,
): Promise<PreparedTool[]> {
  const { definition, resource } = options;
  const hasPage: Record<PageAction, boolean> = {
    list: !!definition.hasList,
    show: !!definition.hasShow,
    edit: !!definition.hasEdit,
    create: !!definition.hasCreate,
  };
  const access = Object.fromEntries(
    await Promise.all(
      PAGE_ACTIONS.map(async (action) => [
        action,
        hasPage[action] && (await deps.canAccess({ action, resource: resource.name, signal })),
      ]),
    ),
  ) as Record<PageAction, boolean>;
  signal.throwIfAborted();

  let sample: RaRecord[] = [];
  if (access.list) {
    sample = await sampleRecords(resource.name, deps.dataProvider, signal);
  }
  signal.throwIfAborted();

  let fields = inferFields(sample, options.isSensitive);
  if (resource.fields) {
    const allowed = new Set(['id', ...resource.fields]);
    fields = fields.filter((field) => allowed.has(field.name));
  }
  const idType = fields.find((field) => field.name === 'id')?.valueType;

  const tools: PreparedTool[] = [];
  const getAction: PageAction | undefined = access.show ? 'show' : access.edit ? 'edit' : undefined;
  if (access.list) tools.push(searchTool(options, deps, fields, getAction !== undefined));
  if (getAction) tools.push(getTool(options, deps, getAction, idType));
  const pages = PAGE_ACTIONS.filter((action) => access[action]);
  if (pages.length > 0) tools.push(openTool(options, deps, pages, idType));
  return tools;
}

async function sampleRecords(
  resource: string,
  dataProvider: DataProvider,
  signal: AbortSignal,
): Promise<RaRecord[]> {
  try {
    const { data } = await dataProvider.getList<RaRecord>(resource, {
      pagination: { page: 1, perPage: SAMPLE_SIZE },
      sort: { field: 'id', order: 'DESC' },
      filter: {},
      ...(dataProvider.supportAbortSignal ? { signal } : {}),
    });
    return data;
  } catch {
    // Without a sample the tools still work; they just can't describe fields.
    return [];
  }
}

function about(options: ResourceToolOptions): string {
  const description = options.resource.description ? ` (${options.resource.description})` : '';
  return `${options.label}${description}`;
}

function representationHint(definition: ResourceDefinition): string {
  return typeof definition.recordRepresentation === 'string'
    ? ` Records are usually named by their ${definition.recordRepresentation} field.`
    : '';
}

function untrustedNote(options: ResourceToolOptions): string {
  return sharedUntrustedNote(options.resource.untrustedContent);
}

function accessCheck(
  deps: ResourceToolDeps,
  resource: string,
  action: PageAction,
): PreparedTool['checkAccess'] {
  return ({ signal }) => deps.canAccess({ action, resource, signal });
}

function dataProviderFailure(error: unknown, what: string): ToolError {
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 404) return new ToolError('not_found', `${what}: not found.`);
  if (status === 401 || status === 403) {
    return new ToolError('forbidden', `${what}: the server refused access.`);
  }
  const suffix = typeof status === 'number' ? ` (HTTP ${status})` : '';
  return new ToolError('unavailable', `${what}: the data provider returned an error${suffix}.`);
}

interface SearchInput {
  q?: string;
  filter?: Record<string, unknown>;
  sort?: { field: string; order?: 'ASC' | 'DESC' };
  page?: number;
  perPage?: number;
}

function searchTool(
  options: ResourceToolOptions,
  deps: ResourceToolDeps,
  fields: FieldInfo[],
  hasGet: boolean,
): PreparedTool {
  const { resource } = options;
  const maxRows = resource.maxRows;
  const perPageDefault = Math.min(DEFAULT_PER_PAGE, maxRows);
  const sortable = fields.filter(isScalarField).map((field) => field.name);
  if (!sortable.includes('id')) sortable.unshift('id');

  const inputSchema: JsonSchema = {
    type: 'object',
    properties: {
      q: {
        type: 'string',
        minLength: 1,
        description: 'Full-text search, if the data source supports it',
      },
      filter: buildFilterSchema(fields, resource.filters),
      sort: {
        type: 'object',
        properties: {
          field: { type: 'string', enum: sortable },
          order: { type: 'string', enum: ['ASC', 'DESC'] },
        },
        required: ['field'],
        additionalProperties: false,
      },
      page: { type: 'integer', minimum: 1, description: 'Page number, from 1' },
      perPage: {
        type: 'integer',
        minimum: 1,
        maximum: maxRows,
        description: `Rows per page, at most ${maxRows} (default ${perPageDefault})`,
      },
    },
    additionalProperties: false,
  };

  const fieldList = fields.length > 0 ? ` Fields: ${fields.map(describeField).join(', ')}.` : '';
  const description =
    `Search ${about(options)} in the app's data, with the current user's permissions. ` +
    `Filter by exact field values (numbers and dates also take _gte and _lte, e.g. a date_gte filter), sort, and page. ` +
    `Returns compact JSON: total, hasMore, page and up to ${maxRows} rows.` +
    fieldList +
    representationHint(options.definition) +
    (hasGet ? ` Use ${resource.toolPrefix}_get for one full record.` : '') +
    untrustedNote(options);

  const tool: ToolDefinition<SearchInput> = {
    name: `${resource.toolPrefix}_search`,
    title: `Search ${options.label}`,
    description,
    inputSchema,
    annotations: toolAnnotations({ kind: 'read', untrustedContent: resource.untrustedContent }),
    execute: async (input, { signal }) => {
      const page = input.page ?? 1;
      const perPage = input.perPage ?? perPageDefault;
      const filter: Record<string, unknown> = { ...input.filter };
      if (input.q !== undefined) filter.q = input.q;
      const sort: SortPayload = input.sort
        ? { field: input.sort.field, order: input.sort.order ?? 'ASC' }
        : { field: 'id', order: 'ASC' };
      let response: Awaited<ReturnType<DataProvider['getList']>>;
      try {
        response = await deps.dataProvider.getList(resource.name, {
          filter,
          sort,
          pagination: { page, perPage },
          ...(deps.dataProvider.supportAbortSignal ? { signal } : {}),
        });
      } catch (error) {
        signal.throwIfAborted();
        throw dataProviderFailure(error, `Searching ${options.label} failed`);
      }
      const rows = response.data.map((record) => pickFields(record, resource.fields));
      const result = listResult(rows, {
        offset: (page - 1) * perPage,
        maxRows: Math.min(perPage, maxRows),
        // Leave room for the page field added below.
        maxBytes: options.maxBytes - (byteLength({ page }) - 1),
        sensitiveFields: options.sensitiveFields,
        ...(response.total !== undefined ? { total: response.total } : {}),
        ...(response.pageInfo?.hasNextPage !== undefined
          ? { hasNextPage: response.pageInfo.hasNextPage }
          : {}),
      });
      return { ...result, page };
    },
  };
  return { tool: tool, checkAccess: accessCheck(deps, resource.name, 'list') };
}

function idSchema(idType: string | undefined): JsonSchema {
  return {
    type: ['string', 'integer'],
    description: `Record id${idType === 'number' ? ' (a number)' : ''}`,
  };
}

/** Matches the id type seen in the sample, so `"7"` finds record `7`. */
function coerceId(id: Identifier, idType: string | undefined): Identifier {
  if (idType === 'number' && typeof id === 'string' && /^-?\d+$/.test(id)) return Number(id);
  if (idType === 'string' && typeof id === 'number') return String(id);
  return id;
}

function getTool(
  options: ResourceToolOptions,
  deps: ResourceToolDeps,
  action: PageAction,
  idType: string | undefined,
): PreparedTool {
  const { resource } = options;
  const what = (id: Identifier) => `${options.singularLabel} ${String(id)}`;
  const tool: ToolDefinition<{ id: Identifier }> = {
    name: `${resource.toolPrefix}_get`,
    title: `Get ${options.singularLabel}`,
    description:
      `Fetch one record of ${about(options)} by id, with all its fields the user may see. ` +
      `Use ${resource.toolPrefix}_search first to find ids.` +
      representationHint(options.definition) +
      untrustedNote(options),
    inputSchema: {
      type: 'object',
      properties: { id: idSchema(idType) },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: toolAnnotations({ kind: 'read', untrustedContent: resource.untrustedContent }),
    execute: async (input, { signal }) => {
      const id = coerceId(input.id, idType);
      let record: RaRecord | undefined;
      try {
        ({ data: record } = await deps.dataProvider.getOne(resource.name, {
          id,
          ...(deps.dataProvider.supportAbortSignal ? { signal } : {}),
        }));
      } catch (error) {
        signal.throwIfAborted();
        throw dataProviderFailure(error, `Fetching ${what(id)} failed`);
      }
      if (!record) throw new ToolError('not_found', `${what(id)}: not found.`);
      // Record-level permission check, like react-admin's show and edit views.
      if (!(await deps.canAccess({ action, resource: resource.name, record, signal }))) {
        throw new ToolError('forbidden', `The current user may not see ${what(id)}.`);
      }
      return itemResult(pickFields(record, resource.fields), {
        maxBytes: options.maxBytes,
        sensitiveFields: options.sensitiveFields,
      });
    },
  };
  return { tool: tool, checkAccess: accessCheck(deps, resource.name, action) };
}

interface OpenInput {
  page: PageAction;
  id?: Identifier;
}

function openTool(
  options: ResourceToolOptions,
  deps: ResourceToolDeps,
  pages: PageAction[],
  idType: string | undefined,
): PreparedTool {
  const { resource } = options;
  const pageNames: Record<PageAction, string> = {
    list: 'list',
    show: 'show (needs id)',
    edit: 'edit (needs id)',
    create: 'create',
  };
  const tool: ToolDefinition<OpenInput> = {
    name: `${resource.toolPrefix}_open`,
    title: `Open ${options.label}`,
    description:
      `Open a page of ${about(options)} in the app, so the user sees it: ` +
      `${pages.map((page) => pageNames[page]).join(', ')}. ` +
      `Changes only what's on screen; it saves nothing. Returns the path opened, with alreadyOpen: true ` +
      `when that page was already on screen (nothing changes then). ` +
      `Refuses while a form on screen has unsaved changes: ask the user to save or discard them first.`,
    inputSchema: {
      type: 'object',
      properties: { page: { type: 'string', enum: pages }, id: idSchema(idType) },
      required: ['page'],
      additionalProperties: false,
    },
    annotations: toolAnnotations({ kind: 'navigate' }),
    execute: async (input, { signal }) => {
      const needsId = input.page === 'show' || input.page === 'edit';
      if (needsId && input.id === undefined) {
        throw new ToolError(
          'invalid_input',
          `Invalid input: /id: is required for the ${input.page} page`,
        );
      }
      if (!(await deps.canAccess({ action: input.page, resource: resource.name, signal }))) {
        throw new ToolError('forbidden', `The current user may not open the ${input.page} page.`);
      }
      const path = deps.createPath({
        resource: resource.name,
        type: input.page,
        ...(needsId && input.id !== undefined ? { id: coerceId(input.id, idType) } : {}),
      });
      if (samePath(path, deps.currentPath())) {
        return { opened: input.page, path, alreadyOpen: true };
      }
      if (deps.hasUnsavedChanges()) {
        throw new ToolError(
          'unsaved_changes',
          'The form on screen has unsaved changes. Ask the user to save or discard them before opening another page.',
        );
      }
      deps.navigate(path);
      return { opened: input.page, path };
    },
  };
  return {
    tool: tool,
    // execute checks the requested page itself, since this check can't see the input.
    checkAccess: () => Promise.resolve(true),
  };
}

function samePath(a: string, b: string): boolean {
  const normalize = (path: string) => path.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
  return normalize(a) === normalize(b);
}
