import type { ToolCallEvent } from '@ra-webmcp/core';
import type { FakeModelContext } from '@ra-webmcp/core/testing';
import { cleanup, waitFor } from '@testing-library/react';
import {
  ListBase,
  useListContext,
  type ListControllerResult,
  type RaRecord,
  type ResourceDefinitions,
} from 'ra-core';
import { useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AgentListTools } from './AgentListTools.js';
import { AgentTools } from './AgentTools.js';
import type { AgentToolsConfig } from './config.js';
import {
  createFakeAuthProvider,
  createFakeDataProvider,
  installFakeModelContext,
  removeModelContext,
  renderInAdmin,
  settle,
  type AccessRule,
} from './testUtils.js';

// Stand-ins for react-admin's filter inputs: list tools only read their props and names.
const SearchInput = (_props: { source: string; alwaysOn?: boolean }) => null;
const SelectInput = (_props: {
  source: string;
  label?: string;
  choices: { id: string; name: string }[];
}) => null;
const ReferenceInput = (_props: { source: string; reference: string; children?: ReactNode }) =>
  null;
const NumberInput = (_props: { source: string }) => null;
const NullableBooleanInput = (_props: { source: string }) => null;
const DateInput = (_props: { source: string }) => null;
const TextInput = (_props: { source: string }) => null;

const orderFilters = [
  <SearchInput key="q" source="q" alwaysOn />,
  <SelectInput
    key="status"
    source="status"
    label="Status"
    choices={[
      { id: 'ordered', name: 'Ordered' },
      { id: 'delivered', name: 'Delivered' },
      { id: 'cancelled', name: 'Cancelled' },
    ]}
  />,
  <ReferenceInput key="customer" source="customer_id" reference="customers" />,
  <NumberInput key="total" source="total_gte" />,
  <NullableBooleanInput key="returned" source="returned" />,
  <DateInput key="date" source="date_gte" />,
  <TextInput key="token" source="card_number" />,
];

const orders: RaRecord[] = Array.from({ length: 30 }, (_, index) => ({
  id: index + 1,
  reference: `REF${String(index + 1).padStart(4, '0')}`,
  status: ['ordered', 'delivered', 'cancelled'][index % 3],
  total: 100 + index * 25,
  customer_id: (index % 10) + 1,
  returned: index % 4 === 0,
  date: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
  card_number: `4111-${index}`,
  notes: `Note ${index + 1}`,
  // An embedded related record, as lists with queryOptions.meta.embed get it.
  customer: { id: (index % 10) + 1, email: `customer${(index % 10) + 1}@example.com` },
  shipping: { city: 'Paris' },
}));

const definitions: ResourceDefinitions = {
  orders: { name: 'orders', hasList: true, hasEdit: true },
  customers: { name: 'customers', hasList: true },
};

const db = { orders, customers: [{ id: 1, name: 'Ada' }] };

const LIST_TOOLS = ['list_filter', 'list_page', 'list_select', 'list_sort'];

const defaultConfig: AgentToolsConfig = { resources: { orders: true, customers: true } };

let modelContext: FakeModelContext;
let list: ListControllerResult | undefined;

const ListProbe = () => {
  const context = useListContext();
  useLayoutEffect(() => {
    list = context;
  });
  return null;
};

beforeEach(() => {
  modelContext = installFakeModelContext();
  list = undefined;
});

afterEach(() => {
  cleanup();
  removeModelContext();
});

function setup(
  options: {
    /** Default: orders and customers allowed. `null`: no AgentTools mounted. */
    config?: AgentToolsConfig | null;
    rule?: AccessRule;
    filters?: ReactNode[] | null;
    resource?: string;
    filterDefaultValues?: Record<string, unknown>;
  } = {},
) {
  const data = createFakeDataProvider(db);
  const auth = createFakeAuthProvider(options.rule);
  const filters = options.filters === null ? undefined : (options.filters ?? orderFilters);
  const config = options.config === undefined ? defaultConfig : options.config;
  const view = (config: AgentToolsConfig | undefined, filterInputs = filters) => (
    <>
      {config ? <AgentTools config={config} /> : null}
      <ListBase
        resource={options.resource ?? 'orders'}
        perPage={10}
        sort={{ field: 'id', order: 'ASC' }}
        disableSyncWithLocation
        {...(options.filterDefaultValues
          ? { filterDefaultValues: options.filterDefaultValues }
          : {})}
      >
        <AgentListTools
          {...(filterInputs ? { filters: filterInputs } : {})}
          {...(options.filterDefaultValues
            ? { filterDefaultValues: options.filterDefaultValues }
            : {})}
        />
        <ListProbe />
      </ListBase>
    </>
  );
  const harness = renderInAdmin(view(config ?? undefined), {
    dataProvider: data.dataProvider,
    authProvider: auth.authProvider,
    definitions,
  });
  return {
    ...data,
    ...auth,
    ...harness,
    rerenderView: (config: AgentToolsConfig | undefined, filterInputs?: ReactNode[]) =>
      harness.rerenderWith(view(config, filterInputs)),
  };
}

async function listToolsRegistered() {
  await waitFor(() =>
    expect(modelContext.toolNames().filter((name) => name.startsWith('list_'))).toEqual(LIST_TOOLS),
  );
}

function inputSchema(name: string) {
  return modelContext.tools.get(name)?.inputSchema as {
    properties: Record<
      string,
      { properties?: Record<string, unknown>; items?: unknown; enum?: unknown[] }
    >;
  };
}

describe('AgentListTools: registration gating', () => {
  it('registers the four list tools once the list has loaded', async () => {
    setup();
    await listToolsRegistered();
  });

  it('registers nothing when the user may not list the resource', async () => {
    const { canAccess } = setup({ rule: ({ action }) => action !== 'list' });
    await waitFor(() =>
      expect(canAccess).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'list', resource: 'orders' }),
      ),
    );
    await settle();
    expect(modelContext.toolNames().filter((name) => name.startsWith('list_'))).toEqual([]);
  });

  it('registers nothing without an AgentTools config', async () => {
    setup({ config: null });
    await waitFor(() => expect(list?.isPending).toBe(false));
    await settle();
    expect(modelContext.toolNames()).toEqual([]);
  });

  it('follows the AgentTools allowlist', async () => {
    setup({ config: { resources: { customers: true } } });
    await waitFor(() => expect(modelContext.toolNames()).toContain('records_search'));
    await settle();
    expect(modelContext.toolNames().filter((name) => name.startsWith('list_'))).toEqual([]);
  });

  it('registers nothing for a resource the config sets to false', async () => {
    setup({ config: { resources: { orders: false, customers: true } } });
    await waitFor(() => expect(modelContext.toolNames()).toContain('records_search'));
    await settle();
    expect(modelContext.toolNames().filter((name) => name.startsWith('list_'))).toEqual([]);
  });

  it('marks every list tool read-only', async () => {
    setup();
    await listToolsRegistered();
    for (const name of LIST_TOOLS) {
      expect(modelContext.tools.get(name)?.annotations).toMatchObject({ readOnlyHint: true });
    }
    expect(modelContext.tools.get('list_filter')?.annotations).toMatchObject({
      untrustedContentHint: true,
    });
    for (const tool of modelContext.tools.values()) expect(tool.exposedTo).toBeUndefined();
  });
});

describe('AgentListTools: input schemas', () => {
  it('builds list_filter keys from the filter inputs, typed by props, names and data', async () => {
    setup();
    await listToolsRegistered();
    const set = inputSchema('list_filter').properties.set?.properties ?? {};
    expect(Object.keys(set)).toEqual([
      'q',
      'status',
      'customer_id',
      'total_gte',
      'returned',
      'date_gte',
    ]);
    expect(set.q).toMatchObject({ type: 'string', description: 'full-text search' });
    expect(set.status).toEqual({
      enum: ['ordered', 'delivered', 'cancelled'],
      description: 'Status',
    });
    expect(set.customer_id).toMatchObject({
      type: ['string', 'integer'],
      description: 'id of a customers record',
    });
    expect(set.total_gte).toEqual({ type: 'number' });
    expect(set.returned).toEqual({ type: 'boolean' });
    expect(set.date_gte).toMatchObject({ type: 'string', description: 'ISO 8601 date' });
    expect(inputSchema('list_filter').properties.remove?.items).toEqual({
      type: 'string',
      enum: ['q', 'status', 'customer_id', 'total_gte', 'returned', 'date_gte'],
    });
  });

  it('never exposes a sensitive field as a filter or sort key', async () => {
    setup();
    await listToolsRegistered();
    expect(inputSchema('list_filter').properties.set?.properties).not.toHaveProperty('card_number');
    expect(inputSchema('list_sort').properties.field?.enum).not.toContain('card_number');
  });

  it('adds the config filters and restricts keys and sort fields to the config fields', async () => {
    setup({
      config: {
        resources: {
          orders: {
            fields: ['status', 'total'],
            filters: { channel: { type: 'string', enum: ['web', 'phone'] } },
          },
        },
      },
    });
    await listToolsRegistered();
    const set = inputSchema('list_filter').properties.set?.properties ?? {};
    expect(Object.keys(set)).toEqual(['q', 'status', 'total_gte']);
    // `channel` isn't in `fields`, so the config's own extra filter is dropped too.
    expect(inputSchema('list_sort').properties.field?.enum).toEqual(['id', 'status', 'total']);
  });

  it('takes extra filter keys from the config, such as a status set by tabs', async () => {
    setup({
      config: {
        resources: { orders: { filters: { channel: { type: 'string', enum: ['web', 'phone'] } } } },
      },
      filters: [<SearchInput key="q" source="q" alwaysOn />],
    });
    await listToolsRegistered();
    expect(inputSchema('list_filter').properties.set?.properties).toEqual({
      q: { type: 'string', description: 'full-text search' },
      channel: { type: 'string', enum: ['web', 'phone'] },
    });
  });

  it('offers scalar fields from the loaded records for list_sort', async () => {
    setup();
    await listToolsRegistered();
    expect(inputSchema('list_sort').properties.field?.enum).toEqual([
      'id',
      'reference',
      'status',
      'total',
      'customer_id',
      'returned',
      'date',
      'notes',
    ]);
  });
});

describe('AgentListTools: driving the list', () => {
  it('list_filter applies filters to the visible list and returns its page', async () => {
    const { getList } = setup();
    await listToolsRegistered();
    const result = (await modelContext.call('list_filter', {
      set: { status: 'delivered', total_gte: 400 },
    })) as Record<string, unknown>;
    expect(list?.filterValues).toEqual({ status: 'delivered', total_gte: 400 });
    expect(list?.displayedFilters).toMatchObject({ status: true, total_gte: true });
    expect(getList).toHaveBeenLastCalledWith(
      'orders',
      expect.objectContaining({ filter: { status: 'delivered', total_gte: 400 } }),
    );
    expect(result).toMatchObject({
      page: 1,
      perPage: 10,
      filter: { status: 'delivered', total_gte: 400 },
      total: 6,
      returned: 6,
      hasMore: false,
    });
    const rows = result.data as Record<string, unknown>[];
    expect(rows.every((row) => row.status === 'delivered' && (row.total as number) >= 400)).toBe(
      true,
    );
  });

  it('list_filter keeps other filters, removes keys and clears', async () => {
    setup();
    await listToolsRegistered();
    await modelContext.call('list_filter', { set: { status: 'ordered', total_gte: 300 } });
    await modelContext.call('list_filter', { set: { returned: true } });
    expect(list?.filterValues).toEqual({ status: 'ordered', total_gte: 300, returned: true });
    await modelContext.call('list_filter', { remove: ['total_gte'] });
    expect(list?.filterValues).toEqual({ status: 'ordered', returned: true });
    expect(list?.displayedFilters).not.toHaveProperty('total_gte');
    await modelContext.call('list_filter', { clear: true, set: { q: 'REF0001' } });
    expect(list?.filterValues).toEqual({ q: 'REF0001' });
  });

  it("list_filter's clear restores the list's default filters", async () => {
    setup({ filterDefaultValues: { status: 'ordered' } });
    await listToolsRegistered();
    expect(list?.filterValues).toEqual({ status: 'ordered' });
    await modelContext.call('list_filter', { set: { status: 'delivered', total_gte: 300 } });
    await modelContext.call('list_filter', { clear: true, set: { returned: true } });
    expect(list?.filterValues).toEqual({ status: 'ordered', returned: true });
    await modelContext.call('list_filter', { clear: true, set: { status: 'cancelled' } });
    expect(list?.filterValues).toEqual({ status: 'cancelled' });
    expect(modelContext.tools.get('list_filter')?.description).toMatch(/default/);
  });

  it('leaves embedded related records out of the rows, keeping their ids', async () => {
    setup();
    await listToolsRegistered();
    const page = (await modelContext.call('list_page', {})) as { data: Record<string, unknown>[] };
    expect(page.data[0]).not.toHaveProperty('customer');
    expect(page.data[0]).toMatchObject({ customer_id: 1, shipping: { city: 'Paris' } });
    expect(JSON.stringify(page)).not.toContain('@example.com');
  });

  it('list_filter rejects unknown keys and empty calls', async () => {
    setup();
    await listToolsRegistered();
    await expect(
      modelContext.call('list_filter', { set: { card_number: '4111' } }),
    ).resolves.toMatchObject({
      error: { code: 'invalid_input' },
    });
    await expect(modelContext.call('list_filter', {})).resolves.toMatchObject({
      error: { code: 'invalid_input' },
    });
    expect(list?.filterValues).toEqual({});
  });

  it('list_sort sorts the visible list', async () => {
    setup();
    await listToolsRegistered();
    const result = (await modelContext.call('list_sort', { field: 'total', order: 'DESC' })) as {
      data: { total: number }[];
      sort: unknown;
    };
    expect(list?.sort).toEqual({ field: 'total', order: 'DESC' });
    expect(result.sort).toEqual({ field: 'total', order: 'DESC' });
    expect(result.data.slice(0, 3).map((row) => row.total)).toEqual([825, 800, 775]);
  });

  it('list_sort defaults to ASC, even on the field already sorted', async () => {
    setup();
    await listToolsRegistered();
    await modelContext.call('list_sort', { field: 'id', order: 'DESC' });
    await modelContext.call('list_sort', { field: 'id' });
    expect(list?.sort).toEqual({ field: 'id', order: 'ASC' });
  });

  it('list_page changes page and perPage, and reads the page without arguments', async () => {
    setup();
    await listToolsRegistered();
    const second = (await modelContext.call('list_page', { page: 2 })) as {
      page: number;
      data: { id: number }[];
    };
    expect(list?.page).toBe(2);
    expect(second.page).toBe(2);
    expect(second.data[0]?.id).toBe(11);

    const resized = (await modelContext.call('list_page', { perPage: 5, page: 3 })) as {
      page: number;
      perPage: number;
      data: { id: number }[];
    };
    expect(list?.perPage).toBe(5);
    expect(resized).toMatchObject({ page: 3, perPage: 5 });
    expect(resized.data.map((row) => row.id)).toEqual([11, 12, 13, 14, 15]);

    const read = (await modelContext.call('list_page', {})) as { page: number; total: number };
    expect(read).toMatchObject({ page: 3, total: 30 });
  });

  it('list_page refuses a page past the end', async () => {
    setup();
    await listToolsRegistered();
    await expect(modelContext.call('list_page', { page: 4 })).resolves.toEqual({
      error: { code: 'invalid_input', message: 'Invalid input: /page: the last page is 3' },
    });
    expect(list?.page).toBe(1);
  });

  it('list_select selects, adds and removes visible rows', async () => {
    setup();
    await listToolsRegistered();
    await expect(modelContext.call('list_select', { ids: [1, '2'] })).resolves.toEqual({
      selected: 2,
      selectedIds: [1, 2],
    });
    expect(list?.selectedIds).toEqual([1, 2]);
    await modelContext.call('list_select', { ids: [3], mode: 'add' });
    expect(list?.selectedIds).toEqual([1, 2, 3]);
    await modelContext.call('list_select', { ids: [2], mode: 'remove' });
    expect(list?.selectedIds).toEqual([1, 3]);
    await modelContext.call('list_select', { ids: [] });
    expect(list?.selectedIds).toEqual([]);
  });

  it('list_select refuses ids that are not on the visible page', async () => {
    setup();
    await listToolsRegistered();
    await expect(modelContext.call('list_select', { ids: [1, 25] })).resolves.toEqual({
      error: { code: 'invalid_input', message: 'Invalid input: /ids: not on the visible page: 25' },
    });
    expect(list?.selectedIds).toEqual([]);
  });

  it('reports each call to onToolCall without the raw input', async () => {
    const events: ToolCallEvent[] = [];
    setup({
      config: { resources: { orders: true }, onToolCall: (event) => void events.push(event) },
    });
    await listToolsRegistered();
    await modelContext.call('list_filter', { set: { q: 'secret search' } });
    const event = events.find((candidate) => candidate.tool === 'list_filter');
    expect(event).toMatchObject({ tool: 'list_filter', resource: 'orders', ok: true });
    expect(event?.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(event)).not.toContain('secret search');
  });
});

describe('AgentListTools: permission denial', () => {
  it('refuses calls once the user loses list access, leaving the list unchanged', async () => {
    const { setRule } = setup();
    await listToolsRegistered();
    setRule(({ action }) => action !== 'list');
    await expect(
      modelContext.call('list_filter', { set: { status: 'delivered' } }),
    ).resolves.toMatchObject({
      error: { code: 'forbidden' },
    });
    await expect(modelContext.call('list_select', { ids: [1] })).resolves.toMatchObject({
      error: { code: 'forbidden' },
    });
    expect(list?.filterValues).toEqual({});
    expect(list?.selectedIds).toEqual([]);
  });
});

describe('AgentListTools: output caps', () => {
  it('returns at most maxRows rows, without sensitive fields', async () => {
    setup({ config: { resources: { orders: { maxRows: 3 } } } });
    await listToolsRegistered();
    const result = (await modelContext.call('list_page', {})) as {
      returned: number;
      hasMore: boolean;
      truncated?: string;
      data: Record<string, unknown>[];
    };
    expect(result).toMatchObject({ returned: 3, hasMore: true, truncated: 'maxRows' });
    expect(result.data.some((row) => 'card_number' in row)).toBe(false);
  });

  it('keeps the result under maxBytes', async () => {
    setup({ config: { resources: { orders: true }, maxBytes: 900 } });
    await listToolsRegistered();
    const result = await modelContext.call('list_page', {});
    expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThanOrEqual(900);
    expect(result).toMatchObject({ truncated: 'maxBytes' });
  });

  it('keeps the result under maxBytes when a filter value is long', async () => {
    setup({ config: { resources: { orders: true }, maxBytes: 900 } });
    await listToolsRegistered();
    const result = await modelContext.call('list_filter', { set: { q: 'x'.repeat(2000) } });
    expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThanOrEqual(900);
    expect(result).toMatchObject({ filterOmitted: true });
  });

  it('keeps the list_select result under maxBytes', async () => {
    setup({ config: { resources: { orders: true }, maxBytes: 40 } });
    await listToolsRegistered();
    const visible = (list?.data ?? []).map((record: { id: number }) => record.id);
    expect(visible.length).toBeGreaterThan(5);
    const result = (await modelContext.call('list_select', { ids: visible })) as {
      selected: number;
      selectedIds: unknown[];
    };
    expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThanOrEqual(40);
    expect(result.selected).toBe(visible.length);
    expect(result.selectedIds.length).toBeLessThan(visible.length); // fewer ids than selected
  });

  it('returns only the configured fields', async () => {
    setup({ config: { resources: { orders: { fields: ['status'] } } } });
    await listToolsRegistered();
    const result = (await modelContext.call('list_page', {})) as {
      data: Record<string, unknown>[];
    };
    expect(Object.keys(result.data[0] ?? {})).toEqual(['id', 'status']);
  });
});

describe('AgentListTools: lifecycle', () => {
  it('unregisters the list tools on unmount', async () => {
    const { unmount } = setup();
    await listToolsRegistered();
    unmount();
    await waitFor(() => expect(modelContext.toolNames()).toEqual([]));
  });

  it('re-registers when the config changes, and drops tools the config no longer allows', async () => {
    const { rerenderView } = setup({ config: { resources: { orders: true } } });
    await listToolsRegistered();
    rerenderView({ resources: { orders: { filters: { channel: { type: 'string' } } } } });
    await waitFor(() =>
      expect(inputSchema('list_filter').properties.set?.properties).toHaveProperty('channel'),
    );
    rerenderView({ resources: { orders: false, customers: true } });
    await waitFor(() =>
      expect(modelContext.toolNames().filter((name) => name.startsWith('list_'))).toEqual([]),
    );
  });

  it('re-registers when the filter inputs change', async () => {
    const { rerenderView } = setup();
    await listToolsRegistered();
    rerenderView(defaultConfig, [<NumberInput key="total" source="total_lte" />]);
    await waitFor(() =>
      expect(Object.keys(inputSchema('list_filter').properties.set?.properties ?? {})).toEqual([
        'total_lte',
      ]),
    );
  });
});
