import type { ToolCallEvent } from '@ra-webmcp/core';
import type { FakeModelContext } from '@ra-webmcp/core/testing';
import { act, waitFor } from '@testing-library/react';
import {
  useLocaleState,
  type I18nProvider,
  type RaRecord,
  type ResourceDefinitions,
} from 'ra-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentTools } from './AgentTools.js';
import type { AgentToolsConfig } from './config.js';
import {
  createFakeAuthProvider,
  createFakeDataProvider,
  installFakeModelContext,
  removeModelContext,
  renderInAdmin,
  settle,
} from './testUtils.js';

const customers: RaRecord[] = Array.from({ length: 40 }, (_, index) => ({
  id: index + 1,
  first_name: `First${index + 1}`,
  last_name: `Last${index + 1}`,
  email: `customer${index + 1}@example.com`,
  password: `secret-${index + 1}`,
  api_key: `key-${index + 1}`,
  total_spent: (index + 1) * 10,
  has_ordered: index % 2 === 0,
  first_seen: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
  groups: ['regular'],
  address: { city: 'Paris', zipcode: '75001' },
}));

const orders: RaRecord[] = Array.from({ length: 30 }, (_, index) => ({
  id: index + 1,
  reference: `REF${String(index + 1).padStart(4, '0')}`,
  status: ['ordered', 'delivered', 'cancelled'][index % 3],
  total: 100 + index * 25,
  customer_id: (index % 10) + 1,
  basket: [{ product_id: 1, quantity: 2 }],
}));

const definitions: ResourceDefinitions = {
  customers: {
    name: 'customers',
    hasList: true,
    hasEdit: true,
    hasCreate: true,
    recordRepresentation: 'last_name',
  },
  orders: { name: 'orders', hasList: true, hasEdit: true, hasShow: true },
  invoices: { name: 'invoices', hasList: true },
  reviews: { name: 'reviews', hasList: true, hasEdit: true },
  products: { name: 'products', hasList: true, hasEdit: true },
  audit_logs: { name: 'audit_logs', hasList: true },
  orderItems: { name: 'orderItems', hasList: true },
};

const db = {
  customers,
  orders,
  invoices: [{ id: 'inv-1', amount: 10 }],
  reviews: [{ id: 1, comment: 'Great' }],
  products: [{ id: 1, name: 'Poster' }],
  audit_logs: [{ id: 1, action: 'login' }],
  orderItems: [{ id: 1, quantity: 2 }],
};

// Most tests here cover the per-resource layout; the generic default has its own block.
const baseConfig: AgentToolsConfig = {
  toolLayout: 'per-resource',
  resources: {
    customers: { description: 'B2B customers and their billing details' },
    orders: { description: 'Orders placed by customers' },
    invoices: true,
    reviews: true,
    audit_logs: false,
    orderItems: true,
  },
};

const ALL_TOOLS = [
  'customers_get',
  'customers_open',
  'customers_search',
  'invoices_open',
  'invoices_search',
  'order_items_open',
  'order_items_search',
  'orders_get',
  'orders_open',
  'orders_search',
  'reviews_get',
  'reviews_open',
  'reviews_search',
];

let modelContext: FakeModelContext;

beforeEach(() => {
  modelContext = installFakeModelContext();
});

afterEach(() => {
  removeModelContext();
  vi.unstubAllGlobals();
});

function setup(
  options: {
    config?: AgentToolsConfig;
    rule?: Parameters<typeof createFakeAuthProvider>[0];
    withAuth?: boolean;
  } = {},
) {
  const data = createFakeDataProvider(db);
  const auth = createFakeAuthProvider(options.rule);
  const config = options.config ?? baseConfig;
  const harness = renderInAdmin(<AgentTools config={config} />, {
    dataProvider: data.dataProvider,
    definitions,
    ...(options.withAuth === false ? {} : { authProvider: auth.authProvider }),
  });
  return { ...data, ...auth, ...harness, config };
}

async function toolsRegistered(names: string[]) {
  await waitFor(() => expect(modelContext.toolNames()).toEqual([...names].sort()));
}

describe('AgentTools: registration gating', () => {
  it('registers search, get and open for each allowed resource', async () => {
    setup();
    await toolsRegistered(ALL_TOOLS);
  });

  it('only exposes resources listed in the config, never false or unlisted ones', async () => {
    setup();
    await toolsRegistered(ALL_TOOLS);
    const names = modelContext.toolNames();
    expect(names.some((name) => name.startsWith('audit_logs'))).toBe(false);
    expect(names.some((name) => name.startsWith('products'))).toBe(false);
  });

  it('skips resources canAccess denies, and asks with the right actions', async () => {
    const { canAccess } = setup({ rule: ({ resource }) => resource !== 'reviews' });
    await toolsRegistered(ALL_TOOLS.filter((name) => !name.startsWith('reviews')));
    expect(canAccess).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'list', resource: 'orders' }),
    );
    expect(canAccess).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'show', resource: 'orders' }),
    );
  });

  it('registers get only with a show or edit view, and search only with list access', async () => {
    setup({ rule: ({ resource, action }) => !(resource === 'orders' && action === 'list') });
    await toolsRegistered(ALL_TOOLS.filter((name) => name !== 'orders_search'));
    expect(modelContext.tools.has('invoices_get')).toBe(false);
  });

  it('offers only the pages the user may open', async () => {
    setup({ rule: ({ resource, action }) => !(resource === 'customers' && action === 'create') });
    await toolsRegistered(ALL_TOOLS);
    const schema = modelContext.tools.get('customers_open')?.inputSchema as {
      properties: { page: { enum: string[] } };
    };
    expect(schema.properties.page.enum).toEqual(['list', 'edit']);
  });

  it('allows everything when the auth provider has no canAccess, like react-admin', async () => {
    setup({ withAuth: false });
    await toolsRegistered(ALL_TOOLS);
  });

  it('registers nothing for resources missing from the app', async () => {
    setup({ config: { toolLayout: 'per-resource', resources: { ghosts: true, invoices: true } } });
    await toolsRegistered(['invoices_open', 'invoices_search']);
  });

  it('registers nothing without WebMCP when the polyfill is off', async () => {
    removeModelContext();
    const { getList } = setup({ config: { ...baseConfig, polyfill: false } });
    await settle();
    expect(getList).not.toHaveBeenCalled();
  });
});

describe('AgentTools: schemas and metadata', () => {
  it('points search to get only for resources that have get', async () => {
    setup();
    await toolsRegistered(ALL_TOOLS);
    expect(modelContext.tools.get('customers_search')?.description).toContain('customers_get');
    expect(modelContext.tools.get('invoices_search')?.description).not.toContain('invoices_get');
  });

  it('builds the search input schema from sampled records, without sensitive fields', async () => {
    setup();
    await toolsRegistered(ALL_TOOLS);
    const schema = modelContext.tools.get('customers_search')?.inputSchema as {
      properties: {
        filter: { properties: Record<string, { type: unknown }>; additionalProperties: boolean };
        sort: { properties: { field: { enum: string[] } } };
        perPage: { maximum: number };
      };
      additionalProperties: boolean;
    };
    expect(schema.additionalProperties).toBe(false);
    const filters = schema.properties.filter.properties;
    expect(filters.total_spent).toMatchObject({ type: 'number' });
    expect(filters.total_spent_gte).toMatchObject({ type: 'number' });
    expect(filters.first_seen_gte).toMatchObject({ type: 'string' });
    expect(filters.has_ordered).toMatchObject({ type: 'boolean' });
    expect(filters.id).toMatchObject({ type: ['string', 'integer'] });
    expect(filters).not.toHaveProperty('password');
    expect(filters).not.toHaveProperty('api_key');
    expect(filters).not.toHaveProperty('groups'); // arrays aren't filterable
    expect(schema.properties.filter.additionalProperties).toBe(false);
    expect(schema.properties.sort.properties.field.enum).not.toContain('password');
    expect(schema.properties.sort.properties.field.enum).toContain('total_spent');
    expect(schema.properties.perPage.maximum).toBe(25);
  });

  it('writes descriptions with the label, config description and inferred fields', async () => {
    setup();
    await toolsRegistered(ALL_TOOLS);
    const search = modelContext.tools.get('orders_search');
    expect(search?.description).toContain('Orders (Orders placed by customers)');
    expect(search?.description).toContain('status (string, e.g. cancelled, delivered, ordered)');
    expect(search?.description).toContain('customer_id (reference to customers)');
    expect(search?.description).toContain('orders_get');
    expect(modelContext.tools.get('customers_search')?.description).toContain(
      'named by their last_name',
    );
    expect(modelContext.tools.get('customers_search')?.description).not.toContain('password');
  });

  it('sets read-only and untrusted-content hints', async () => {
    setup({
      config: {
        ...baseConfig,
        resources: { ...baseConfig.resources, invoices: { untrustedContent: false } },
      },
    });
    await toolsRegistered(ALL_TOOLS);
    expect(modelContext.tools.get('orders_search')?.annotations).toEqual({
      readOnlyHint: true,
      untrustedContentHint: true,
    });
    expect(modelContext.tools.get('orders_get')?.annotations).toEqual({
      readOnlyHint: true,
      untrustedContentHint: true,
    });
    // open can return the list's rows once it filters the list.
    expect(modelContext.tools.get('orders_open')?.annotations).toEqual({
      readOnlyHint: true,
      untrustedContentHint: true,
    });
    expect(modelContext.tools.get('invoices_search')?.annotations).toEqual({ readOnlyHint: true });
    expect(modelContext.tools.get('invoices_open')?.annotations).toEqual({ readOnlyHint: true });
  });

  it('never passes exposedTo unless configured', async () => {
    setup();
    await toolsRegistered(ALL_TOOLS);
    for (const tool of modelContext.tools.values()) expect(tool.exposedTo).toBeUndefined();
  });

  it('honors per-resource maxRows and fields', async () => {
    setup({
      config: {
        toolLayout: 'per-resource',
        resources: { customers: { maxRows: 5, fields: ['last_name', 'email', 'password'] } },
      },
    });
    await toolsRegistered(['customers_get', 'customers_open', 'customers_search']);
    const schema = modelContext.tools.get('customers_search')?.inputSchema as {
      properties: { perPage: { maximum: number }; filter: { properties: Record<string, unknown> } };
    };
    expect(schema.properties.perPage.maximum).toBe(5);
    expect(Object.keys(schema.properties.filter.properties).sort()).toEqual([
      'email',
      'id',
      'last_name',
    ]);
  });
});

describe('AgentTools: happy path', () => {
  it('searches through the data provider with filters, sort and paging', async () => {
    const { getList } = setup();
    await toolsRegistered(ALL_TOOLS);
    getList.mockClear();

    const result = (await modelContext.call('orders_search', {
      filter: { status: 'delivered', total_gte: 300 },
      sort: { field: 'total', order: 'DESC' },
      perPage: 3,
      page: 1,
    })) as { total: number; returned: number; hasMore: boolean; page: number; data: RaRecord[] };

    expect(getList).toHaveBeenCalledWith('orders', {
      filter: { status: 'delivered', total_gte: 300 },
      sort: { field: 'total', order: 'DESC' },
      pagination: { page: 1, perPage: 3 },
    });
    expect(result).toMatchObject({ total: 7, returned: 3, hasMore: true, page: 1 });
    expect(result.data.map((row) => row.total as number)).toEqual([800, 725, 650]);
  });

  it('passes q as a filter and defaults to 10 rows sorted by id', async () => {
    const { getList } = setup();
    await toolsRegistered(ALL_TOOLS);
    getList.mockClear();
    await modelContext.call('customers_search', { q: 'customer1' });
    expect(getList).toHaveBeenCalledWith('customers', {
      filter: { q: 'customer1' },
      sort: { field: 'id', order: 'ASC' },
      pagination: { page: 1, perPage: 10 },
    });
  });

  it('gets one record, coercing a numeric string id', async () => {
    const { getOne } = setup();
    await toolsRegistered(ALL_TOOLS);
    const result = await modelContext.call('orders_get', { id: '7' });
    expect(getOne).toHaveBeenCalledWith('orders', { id: 7 });
    expect(result).toEqual({ data: orders[6] });
  });

  it('reports a missing record as not_found', async () => {
    setup();
    await toolsRegistered(ALL_TOOLS);
    await expect(modelContext.call('orders_get', { id: 999 })).resolves.toEqual({
      error: { code: 'not_found', message: 'Fetching Order 999 failed: not found.' },
    });
  });

  it('opens pages through the router', async () => {
    const { location } = setup();
    await toolsRegistered(ALL_TOOLS);

    await expect(modelContext.call('orders_open', { page: 'show', id: 3 })).resolves.toEqual({
      opened: 'show',
      path: '/orders/3/show',
    });
    await waitFor(() => expect(location.pathname).toBe('/orders/3/show'));

    await modelContext.call('customers_open', { page: 'create' });
    await waitFor(() => expect(location.pathname).toBe('/customers/create'));

    await expect(modelContext.call('orders_open', { page: 'edit' })).resolves.toMatchObject({
      error: { code: 'invalid_input' },
    });
  });

  it('does not navigate again to the page already on screen', async () => {
    const { location } = setup();
    await toolsRegistered(ALL_TOOLS);
    await expect(modelContext.call('orders_open', { page: 'show', id: 3 })).resolves.toEqual({
      opened: 'show',
      path: '/orders/3/show',
    });
    await waitFor(() => expect(location.pathname).toBe('/orders/3/show'));
    await expect(modelContext.call('orders_open', { page: 'show', id: '3' })).resolves.toEqual({
      opened: 'show',
      path: '/orders/3/show',
      alreadyOpen: true,
    });
    expect(modelContext.tools.get('orders_open')?.description).toMatch(/already on screen/);
  });

  it('rejects unknown filters and out-of-range paging', async () => {
    const { getList } = setup();
    await toolsRegistered(ALL_TOOLS);
    getList.mockClear();
    await expect(
      modelContext.call('customers_search', { filter: { password: 'secret-1' } }),
    ).resolves.toMatchObject({ error: { code: 'invalid_input' } });
    await expect(modelContext.call('customers_search', { perPage: 100 })).resolves.toMatchObject({
      error: { code: 'invalid_input' },
    });
    await expect(
      modelContext.call('customers_search', { sort: { field: 'password' } }),
    ).resolves.toMatchObject({ error: { code: 'invalid_input' } });
    expect(getList).not.toHaveBeenCalled();
  });

  it('reports every call to onToolCall without the raw input', async () => {
    const events: ToolCallEvent[] = [];
    setup({ config: { ...baseConfig, onToolCall: (event) => void events.push(event) } });
    await toolsRegistered(ALL_TOOLS);
    await modelContext.call('orders_get', { id: 12345 });
    await waitFor(() => expect(events).toHaveLength(1));
    expect(events[0]).toMatchObject({
      tool: 'orders_get',
      resource: 'orders',
      ok: false,
      errorCode: 'not_found',
    });
    expect(JSON.stringify(events)).not.toContain('12345');
  });
});

describe('AgentTools: permission denial at call time', () => {
  it('refuses search and get after access is revoked, without calling the data provider', async () => {
    const { setRule, getList, getOne } = setup();
    await toolsRegistered(ALL_TOOLS);
    getList.mockClear();
    setRule(({ resource }) => resource !== 'orders');

    await expect(modelContext.call('orders_search', {})).resolves.toMatchObject({
      error: { code: 'forbidden' },
    });
    await expect(modelContext.call('orders_get', { id: 1 })).resolves.toMatchObject({
      error: { code: 'forbidden' },
    });
    expect(getList).not.toHaveBeenCalled();
    expect(getOne).not.toHaveBeenCalled();
  });

  it('checks access to the specific record in get', async () => {
    const { setRule } = setup();
    await toolsRegistered(ALL_TOOLS);
    setRule(({ record }) => record?.id !== 2);
    await expect(modelContext.call('orders_get', { id: 1 })).resolves.toMatchObject({
      data: { id: 1 },
    });
    await expect(modelContext.call('orders_get', { id: 2 })).resolves.toEqual({
      error: { code: 'forbidden', message: 'The current user may not see Order 2.' },
    });
  });

  it('refuses to open a page the user lost access to', async () => {
    const { setRule, location } = setup();
    await toolsRegistered(ALL_TOOLS);
    setRule(({ action }) => action !== 'edit');
    await expect(modelContext.call('orders_open', { page: 'edit', id: 1 })).resolves.toMatchObject({
      error: { code: 'forbidden' },
    });
    expect(location.pathname).toBe('/');
  });

  it('refuses with unavailable when a record or page check fails', async () => {
    const { setRule, location } = setup();
    await toolsRegistered(ALL_TOOLS);
    const unavailable = {
      error: {
        code: 'unavailable',
        message: "The current user's permissions could not be checked; nothing was done.",
      },
    };
    setRule(({ record, action }) => {
      if (record || action === 'edit') throw new Error('auth server down');
      return true;
    });
    await expect(modelContext.call('orders_get', { id: 1 })).resolves.toEqual(unavailable);
    await expect(modelContext.call('orders_open', { page: 'edit', id: 1 })).resolves.toEqual(
      unavailable,
    );
    expect(location.pathname).toBe('/');
  });
});

describe('AgentTools: output caps and redaction', () => {
  it('never returns sensitive fields, in search or get', async () => {
    setup();
    await toolsRegistered(ALL_TOOLS);
    const search = await modelContext.call('customers_search', { perPage: 25 });
    const get = await modelContext.call('customers_get', { id: 1 });
    for (const result of [search, get]) {
      const json = JSON.stringify(result);
      expect(json).not.toContain('secret-');
      expect(json).not.toContain('key-');
      expect(json).not.toContain('password');
    }
    expect((get as { data: RaRecord }).data).toMatchObject({
      id: 1,
      email: 'customer1@example.com',
    });
  });

  it('caps rows at maxRows even if the data provider returns more', async () => {
    const { getList } = setup({ config: { ...baseConfig, maxRows: 4 } });
    await toolsRegistered(ALL_TOOLS);
    getList.mockResolvedValueOnce({ data: customers, total: customers.length });
    const result = (await modelContext.call('customers_search', { perPage: 4 })) as {
      returned: number;
      hasMore: boolean;
      truncated: string;
    };
    expect(result).toMatchObject({ returned: 4, hasMore: true, truncated: 'maxRows' });
  });

  it('keeps results under maxBytes', async () => {
    setup({ config: { ...baseConfig, maxBytes: 1200 } });
    await toolsRegistered(ALL_TOOLS);
    const result = await modelContext.call('customers_search', { perPage: 25 });
    expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThanOrEqual(1200);
    expect(result).toMatchObject({ hasMore: true, truncated: 'maxBytes' });
  });

  it('returns only configured fields', async () => {
    setup({
      config: { toolLayout: 'per-resource', resources: { customers: { fields: ['last_name'] } } },
    });
    await toolsRegistered(['customers_get', 'customers_open', 'customers_search']);
    const result = (await modelContext.call('customers_search', { perPage: 1 })) as {
      data: RaRecord[];
    };
    expect(result.data).toEqual([{ id: 1, last_name: 'Last1' }]);
  });
});

describe('AgentTools: lifecycle', () => {
  it('re-registers with translated labels when the locale changes', async () => {
    let locale = 'en';
    const labels: Record<string, string> = { en: 'Orders', fr: 'Commandes' };
    const i18nProvider: I18nProvider = {
      translate: (key: string, options?: { _?: string }) =>
        key === 'resources.orders.name' ? labels[locale]! : (options?._ ?? key),
      changeLocale: (next) => {
        locale = next;
        return Promise.resolve();
      },
      getLocale: () => locale,
    };
    let setLocale: (next: string) => void = () => undefined;
    const LocaleSwitch = () => {
      setLocale = useLocaleState()[1];
      return null;
    };
    const data = createFakeDataProvider(db);
    renderInAdmin(
      <>
        <LocaleSwitch />
        <AgentTools config={{ ...baseConfig, resources: { orders: true } }} />
      </>,
      { dataProvider: data.dataProvider, definitions, i18nProvider },
    );
    await waitFor(() =>
      expect(modelContext.tools.get('orders_search')?.description).toContain('Orders'),
    );
    act(() => setLocale('fr'));
    await waitFor(() =>
      expect(modelContext.tools.get('orders_search')?.description).toContain('Commandes'),
    );
  });

  it('unregisters every tool on unmount', async () => {
    const { unmount } = setup();
    await toolsRegistered(ALL_TOOLS);
    unmount();
    expect(modelContext.toolNames()).toEqual([]);
  });

  it('re-registers when the config changes', async () => {
    const { rerenderWith } = setup();
    await toolsRegistered(ALL_TOOLS);
    rerenderWith(
      <AgentTools config={{ toolLayout: 'per-resource', resources: { invoices: true } }} />,
    );
    await toolsRegistered(['invoices_open', 'invoices_search']);
  });

  it('does not re-register for an equal config or a new onToolCall', async () => {
    const { rerenderWith } = setup();
    await toolsRegistered(ALL_TOOLS);
    const registerSpy = vi.spyOn(modelContext, 'registerTool');
    const events: ToolCallEvent[] = [];
    rerenderWith(
      <AgentTools
        config={{ ...structuredClone(baseConfig), onToolCall: (event) => void events.push(event) }}
      />,
    );
    await settle();
    expect(registerSpy).not.toHaveBeenCalled();
    // The new callback is used without re-registering.
    await modelContext.call('orders_open', { page: 'list' });
    await waitFor(() => expect(events).toHaveLength(1));
  });

  it('does not register tools when unmounted during setup', async () => {
    const { unmount } = setup();
    unmount();
    await settle();
    expect(modelContext.toolNames()).toEqual([]);
  });
});

describe('AgentTools: generic layout (the default)', () => {
  const { toolLayout: _perResource, ...genericConfig } = baseConfig;
  const GENERIC_TOOLS = ['records_get', 'records_open', 'records_search'];

  it('is the default layout', async () => {
    setup({ config: genericConfig });
    await toolsRegistered(GENERIC_TOOLS);
  });

  it('reports the resource of each call to onToolCall', async () => {
    const onToolCall = vi.fn();
    setup({ config: { ...genericConfig, onToolCall } });
    await toolsRegistered(GENERIC_TOOLS);
    await modelContext.call('records_search', { resource: 'orders', perPage: 1 });
    await modelContext.call('records_get', { resource: 'customers', id: 1 });
    await waitFor(() => expect(onToolCall).toHaveBeenCalledTimes(2));
    expect(onToolCall.mock.calls.map(([event]) => (event as ToolCallEvent).resource)).toEqual([
      'orders',
      'customers',
    ]);
  });

  it('lists the resources each tool works for', async () => {
    setup({ config: genericConfig });
    await toolsRegistered(GENERIC_TOOLS);
    expect(modelContext.tools.get('records_get')?.description).toContain(
      'Works for these resources: customers, orders, reviews.',
    );
  });

  function resourceEnum(name: string): unknown {
    const schema = modelContext.tools.get(name)?.inputSchema as {
      properties: { resource: { enum: string[] } };
      required: string[];
    };
    expect(schema.required).toContain('resource');
    return schema.properties.resource.enum;
  }

  it('registers one search, get and open tool with a resource argument', async () => {
    setup({ config: genericConfig });
    await toolsRegistered(GENERIC_TOOLS);
    expect(resourceEnum('records_search')).toEqual([
      'customers',
      'invoices',
      'orderItems',
      'orders',
      'reviews',
    ]);
    expect(resourceEnum('records_get')).toEqual(['customers', 'orders', 'reviews']);
  });

  it('describes every resource without naming per-resource tools', async () => {
    setup({ config: genericConfig });
    await toolsRegistered(GENERIC_TOOLS);
    const description = modelContext.tools.get('records_search')?.description ?? '';
    expect(description).toContain('resource "orders"');
    expect(description).toContain('Orders placed by customers');
    expect(description).toContain('total_spent');
    expect(description).not.toMatch(/\b(customers|orders)_(search|get|open)\b/);
    expect(modelContext.tools.get('records_search')?.annotations).toMatchObject({
      readOnlyHint: true,
      untrustedContentHint: true,
    });
  });

  it('runs the resource tool with the rest of the input', async () => {
    const { location } = setup({ config: genericConfig });
    await toolsRegistered(GENERIC_TOOLS);

    const result = (await modelContext.call('records_search', {
      resource: 'orders',
      filter: { status: 'delivered' },
      perPage: 2,
    })) as { total: number; data: { status: string }[] };
    expect(result.total).toBe(10);
    expect(result.data.map((row) => row.status)).toEqual(['delivered', 'delivered']);

    const customer = (await modelContext.call('records_get', {
      resource: 'customers',
      id: '3',
    })) as { data: Record<string, unknown> };
    expect(customer.data.id).toBe(3);
    expect(customer.data).not.toHaveProperty('password');

    await modelContext.call('records_open', { resource: 'orders', page: 'show', id: 3 });
    await waitFor(() => expect(location.pathname).toBe('/orders/3/show'));
  });

  it("validates the rest of the input against the resource's own schema", async () => {
    setup({ config: genericConfig });
    await toolsRegistered(GENERIC_TOOLS);
    await expect(
      modelContext.call('records_search', { resource: 'orders', filter: { nope: 1 } }),
    ).resolves.toMatchObject({ error: { code: 'invalid_input' } });
    await expect(
      modelContext.call('records_open', { resource: 'invoices', page: 'edit', id: 1 }),
    ).resolves.toMatchObject({ error: { code: 'invalid_input' } });
    await expect(
      modelContext.call('records_get', { resource: 'invoices', id: 1 }),
    ).resolves.toMatchObject({ error: { code: 'invalid_input' } });
  });

  it("checks the resource's permission on every call", async () => {
    const { setRule, getList } = setup({ config: genericConfig });
    await toolsRegistered(GENERIC_TOOLS);
    getList.mockClear();
    setRule(({ resource }) => resource !== 'orders');

    await expect(
      modelContext.call('records_search', { resource: 'orders' }),
    ).resolves.toMatchObject({ error: { code: 'forbidden' } });
    expect(getList).not.toHaveBeenCalled();
    await expect(
      modelContext.call('records_search', { resource: 'customers', perPage: 1 }),
    ).resolves.toMatchObject({ total: 40 });
  });
});
