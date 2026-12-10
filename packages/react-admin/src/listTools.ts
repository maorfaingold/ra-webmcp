import {
  byteLength,
  canonicalJson,
  listResult,
  toJsonValue,
  toolAnnotations,
  ToolError,
  type JsonObject,
  type JsonSchema,
  type SensitiveFieldsOption,
  type ToolDefinition,
} from '@ra-webmcp/core';
import type { Identifier, RaRecord, SortPayload } from 'ra-core';

import type { ResolvedResourceConfig } from './config.js';
import { describeField, isScalarField, type FieldInfo } from './fields.js';
import type { ListFilterKey } from './listFilters.js';
import type { CanAccess, PreparedTool } from './resourceTools.js';
import { pickFields, untrustedNote, withoutEmbeddedRecords } from './shared.js';

/** The parts of react-admin's list context that list tools read and drive. */
export interface ListView {
  resource: string;
  data?: RaRecord[] | undefined;
  total?: number | undefined;
  hasNextPage?: boolean | undefined;
  page: number;
  perPage: number;
  sort: SortPayload;
  filterValues: Record<string, unknown>;
  displayedFilters: Record<string, unknown> | undefined;
  selectedIds: Identifier[];
  isPending: boolean;
  isFetching?: boolean | undefined;
  error?: unknown;
  setFilters: (
    filters: Record<string, unknown>,
    displayedFilters?: unknown,
    debounce?: boolean,
  ) => void;
  setSort: (sort: SortPayload) => void;
  setPage: (page: number) => void;
  setPerPage: (perPage: number) => void;
  onSelect: (ids: Identifier[]) => void;
}

export interface ListToolDeps {
  /** The list as currently rendered. */
  getList: () => ListView;
  /**
   * Resolves `true` once `until` holds for the rendered list, or `false` if it
   * doesn't within the component's timeout. Rejects if `signal` aborts.
   */
  waitForList: (until: (list: ListView) => boolean, signal: AbortSignal) => Promise<boolean>;
  canAccess: CanAccess;
  /** The list's default filters (`<List filterDefaultValues>`), which `clear` restores. */
  defaultFilters: () => Record<string, unknown>;
}

export interface ListToolOptions {
  resource: ResolvedResourceConfig;
  /** Plural label, such as "Orders". */
  label: string;
  filterKeys: readonly ListFilterKey[];
  /** Fields inferred from the list's records, sensitive and unconfigured fields removed. */
  fields: readonly FieldInfo[];
  maxBytes: number;
  sensitiveFields: SensitiveFieldsOption;
}

const MAX_PER_PAGE = 100;
const MAX_SELECT = 100;

/**
 * Tools that drive the list on screen: `list_filter`, `list_sort`,
 * `list_page` and `list_select`. They change what the user sees, never data,
 * and each returns the visible page so the agent sees what the user sees.
 */
export function prepareListTools(options: ListToolOptions, deps: ListToolDeps): PreparedTool[] {
  return [
    filterTool(options, deps),
    sortTool(options, deps),
    pageTool(options, deps),
    selectTool(options, deps),
  ];
}

function about(options: ListToolOptions): string {
  const description = options.resource.description ? ` (${options.resource.description})` : '';
  return `the ${options.label} list on screen${description}`;
}

function returnsNote(options: ListToolOptions): string {
  return (
    ` Returns the visible page as compact JSON: page, perPage, sort, filter, selected (count), total, hasMore and up to ${options.resource.maxRows} rows.` +
    untrustedNote(options.resource.untrustedContent)
  );
}

function listAccess(options: ListToolOptions, deps: ListToolDeps): PreparedTool['checkAccess'] {
  return ({ signal }) =>
    deps.canAccess({ action: 'list', resource: options.resource.name, signal });
}

function settled(list: ListView): boolean {
  return !list.isPending && !list.isFetching;
}

/** The visible page, capped and with sensitive fields removed. */
function visiblePage(options: ListToolOptions, list: ListView, stillLoading: boolean): JsonObject {
  if (list.error && !list.data) {
    throw new ToolError('unavailable', `The ${options.label} list failed to load.`);
  }
  const base: JsonObject = {
    page: list.page,
    perPage: list.perPage,
    sort: { field: list.sort.field, order: list.sort.order },
    selected: list.selectedIds.length,
    ...(stillLoading ? { loading: true } : {}),
  };
  const withFilter: JsonObject = {
    ...base,
    filter: toJsonValue(list.filterValues, options.sensitiveFields),
  };
  // A long filter value (a pasted search text) must not crowd out the rows or the byte cap.
  const extras =
    byteLength(withFilter) <= options.maxBytes / 2 ? withFilter : { ...base, filterOmitted: true };
  const rows = (list.data ?? []).map((record) =>
    withoutEmbeddedRecords(pickFields(record, options.resource.fields)),
  );
  const result = listResult(rows, {
    offset: (list.page - 1) * list.perPage,
    maxRows: options.resource.maxRows,
    // Leave room for the fields in `extras`.
    maxBytes: options.maxBytes - (byteLength(extras) - 1),
    sensitiveFields: options.sensitiveFields,
    ...(list.total !== undefined ? { total: list.total } : {}),
    ...(list.hasNextPage !== undefined ? { hasNextPage: list.hasNextPage } : {}),
  });
  return { ...extras, ...(result as unknown as JsonObject) };
}

async function afterChange(
  options: ListToolOptions,
  deps: ListToolDeps,
  until: (list: ListView) => boolean,
  signal: AbortSignal,
): Promise<JsonObject> {
  const done = await deps.waitForList((list) => until(list) && settled(list), signal);
  return visiblePage(options, deps.getList(), !done);
}

/** react-admin drops empty filter values (`''`, `null`, `undefined`, `{}`) when it stores filters. */
function withoutEmpty(values: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    let kept = value;
    if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
      kept = withoutEmpty(value as Record<string, unknown>);
      if (Object.keys(kept as object).length === 0) continue;
    }
    if (kept === '' || kept === null || kept === undefined) continue;
    result[key] = kept;
  }
  return result;
}

interface FilterInput {
  set?: Record<string, unknown>;
  remove?: string[];
  clear?: boolean;
}

function filterTool(options: ListToolOptions, deps: ListToolDeps): PreparedTool {
  const keys = options.filterKeys.map((filter) => filter.key);
  const properties: Record<string, JsonSchema> = {};
  for (const filter of options.filterKeys) properties[filter.key] = filter.schema;

  const inputSchema: JsonSchema = {
    type: 'object',
    properties: {
      set: {
        type: 'object',
        properties,
        additionalProperties: false,
        description: 'Filter values to apply, by key',
      },
      remove: {
        type: 'array',
        items: { type: 'string', enum: keys },
        description: 'Filter keys to remove',
      },
      clear: {
        type: 'boolean',
        description:
          "Reset the filters this tool controls to the list's defaults before applying set",
      },
    },
    additionalProperties: false,
  };
  const keyList =
    keys.length > 0
      ? ` Filter keys: ${keys.join(', ')}.`
      : ' This list has no filters the agent may set.';

  const tool: ToolDefinition<FilterInput> = {
    name: 'list_filter',
    title: `Filter ${options.label}`,
    description:
      `Filter ${about(options)} with its own filters; the user sees the list update. ` +
      `Filters not given are kept unless clear is true, which resets them to the list's defaults. ` +
      `Changes only the screen, not data.` +
      keyList +
      returnsNote(options),
    inputSchema,
    annotations: toolAnnotations({
      kind: 'navigate',
      untrustedContent: options.resource.untrustedContent,
    }),
    execute: async (input, { signal }) => {
      if (input.set === undefined && input.remove === undefined && input.clear !== true) {
        throw new ToolError('invalid_input', 'Invalid input: give set, remove or clear.');
      }
      const list = deps.getList();
      const fromInputs = new Set(options.filterKeys.filter((f) => f.fromInput).map((f) => f.key));
      const next: Record<string, unknown> = { ...list.filterValues };
      const displayed: Record<string, unknown> = { ...list.displayedFilters };
      const removed = new Set<string>(input.remove ?? []);
      if (input.clear) for (const key of keys) removed.add(key);
      for (const key of removed) {
        delete next[key];
        delete displayed[key];
      }
      if (input.clear) Object.assign(next, deps.defaultFilters());
      for (const [key, value] of Object.entries(input.set ?? {})) {
        next[key] = value;
        // Show the filter's input, so the user sees what the agent applied.
        if (fromInputs.has(key)) displayed[key] = true;
      }
      const target = canonicalJson(withoutEmpty(next));
      list.setFilters(next, displayed, false);
      return afterChange(
        options,
        deps,
        (current) => canonicalJson(withoutEmpty(current.filterValues)) === target,
        signal,
      );
    },
  };
  return { tool, checkAccess: listAccess(options, deps) };
}

interface SortInput {
  field: string;
  order?: 'ASC' | 'DESC';
}

function sortTool(options: ListToolOptions, deps: ListToolDeps): PreparedTool {
  const sortable = options.fields.filter(isScalarField).map((field) => field.name);
  if (!sortable.includes('id')) sortable.unshift('id');
  const fieldList =
    options.fields.length > 0
      ? ` Fields: ${options.fields.filter(isScalarField).map(describeField).join(', ')}.`
      : '';

  const tool: ToolDefinition<SortInput> = {
    name: 'list_sort',
    title: `Sort ${options.label}`,
    description:
      `Sort ${about(options)} by one field; the user sees the list update and it goes back to page 1. ` +
      `Order defaults to ASC.` +
      fieldList +
      returnsNote(options),
    inputSchema: {
      type: 'object',
      properties: {
        field: { type: 'string', enum: sortable },
        order: { type: 'string', enum: ['ASC', 'DESC'] },
      },
      required: ['field'],
      additionalProperties: false,
    },
    annotations: toolAnnotations({
      kind: 'navigate',
      untrustedContent: options.resource.untrustedContent,
    }),
    execute: async (input, { signal }) => {
      const sort: SortPayload = { field: input.field, order: input.order ?? 'ASC' };
      deps.getList().setSort(sort);
      return afterChange(
        options,
        deps,
        (list) => list.sort.field === sort.field && list.sort.order === sort.order,
        signal,
      );
    },
  };
  return { tool, checkAccess: listAccess(options, deps) };
}

interface PageInput {
  page?: number;
  perPage?: number;
}

function pageTool(options: ListToolOptions, deps: ListToolDeps): PreparedTool {
  const tool: ToolDefinition<PageInput> = {
    name: 'list_page',
    title: `Page through ${options.label}`,
    description:
      `Go to a page of ${about(options)}, or change how many rows it shows; the user sees the list update. ` +
      `Call it with no arguments to read the visible page without changing anything.` +
      returnsNote(options),
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'integer', minimum: 1, description: 'Page number, from 1' },
        perPage: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_PER_PAGE,
          description: `Rows per page on screen, at most ${MAX_PER_PAGE} (results return at most ${options.resource.maxRows})`,
        },
      },
      additionalProperties: false,
    },
    annotations: toolAnnotations({
      kind: 'navigate',
      untrustedContent: options.resource.untrustedContent,
    }),
    execute: async (input, { signal }) => {
      const list = deps.getList();
      const perPage = input.perPage ?? list.perPage;
      if (input.page !== undefined && list.total !== undefined) {
        const lastPage = Math.max(1, Math.ceil(list.total / perPage));
        if (input.page > lastPage) {
          throw new ToolError(
            'invalid_input',
            `Invalid input: /page: the last page is ${lastPage}`,
          );
        }
      }
      if (input.perPage !== undefined && input.perPage !== list.perPage) {
        // Changing perPage goes back to page 1, so it comes first.
        list.setPerPage(input.perPage);
        await deps.waitForList((current) => current.perPage === perPage, signal);
      }
      const page = input.page ?? deps.getList().page;
      if (page !== deps.getList().page) deps.getList().setPage(page);
      return afterChange(
        options,
        deps,
        (current) => current.page === page && current.perPage === perPage,
        signal,
      );
    },
  };
  return { tool, checkAccess: listAccess(options, deps) };
}

interface SelectInput {
  ids: Identifier[];
  mode?: 'replace' | 'add' | 'remove';
}

function selectTool(options: ListToolOptions, deps: ListToolDeps): PreparedTool {
  const tool: ToolDefinition<SelectInput> = {
    name: 'list_select',
    title: `Select ${options.label}`,
    description:
      `Select rows of ${about(options)} by id, ready for a bulk action that the user runs. ` +
      `Only rows on the visible page can be selected. mode: replace (default) sets the selection, add and remove change it; ` +
      `replace with an empty ids list clears it. Returns the number selected and their ids (fewer ids when they don't all fit).`,
    inputSchema: {
      type: 'object',
      properties: {
        ids: {
          type: 'array',
          items: { type: ['string', 'integer'] },
          maxItems: MAX_SELECT,
          description: 'Record ids from the visible page',
        },
        mode: { type: 'string', enum: ['replace', 'add', 'remove'] },
      },
      required: ['ids'],
      additionalProperties: false,
    },
    annotations: toolAnnotations({ kind: 'navigate' }),
    execute: async (input, { signal }) => {
      const list = deps.getList();
      const visible = new Map((list.data ?? []).map((record) => [String(record.id), record.id]));
      const missing = input.ids.filter((id) => !visible.has(String(id)));
      if (missing.length > 0) {
        throw new ToolError(
          'invalid_input',
          `Invalid input: /ids: not on the visible page: ${missing.map(String).join(', ')}`,
        );
      }
      const ids = input.ids.map((id) => visible.get(String(id)) as Identifier);
      const current = list.selectedIds;
      const has = (set: Identifier[], id: Identifier) =>
        set.some((other) => String(other) === String(id));
      let next: Identifier[];
      switch (input.mode ?? 'replace') {
        case 'add':
          next = [...current, ...ids.filter((id) => !has(current, id))];
          break;
        case 'remove':
          next = current.filter((id) => !has(ids, id));
          break;
        default:
          next = ids;
      }
      list.onSelect(next);
      const target = next.map(String).sort().join('\u0000');
      await deps.waitForList(
        (latest) => latest.selectedIds.map(String).sort().join('\u0000') === target,
        signal,
      );
      const selectedIds = deps.getList().selectedIds;
      // Fewer ids than `selected` when they don't all fit in maxBytes.
      const shown = selectedIds.slice(0, MAX_SELECT);
      const build = (): JsonObject => ({ selected: selectedIds.length, selectedIds: shown });
      while (shown.length > 0 && byteLength(build()) > options.maxBytes) shown.pop();
      return build();
    },
  };
  return { tool, checkAccess: listAccess(options, deps) };
}
