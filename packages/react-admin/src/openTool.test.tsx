// The open tool's filter, sort and values: it opens a page, then applies them
// through that page's own tools (list_filter, list_sort, form_fill), so an
// agent that sees new tools only on its next turn can still filter or fill.
import type { FakeModelContext } from '@ra-webmcp/core/testing';
import { act, cleanup, waitFor } from '@testing-library/react';
import {
  Form,
  ListBase,
  RecordContextProvider,
  required,
  ResourceContextProvider,
  useInput,
  useListContext,
  useLocation,
  type InputProps,
  type ListControllerResult,
  type RaRecord,
  type ResourceDefinitions,
} from 'ra-core';
import { useLayoutEffect, type ReactNode } from 'react';
import { useFormContext, type FieldValues, type UseFormReturn } from 'react-hook-form';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentFormTools } from './AgentFormTools.js';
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
const SelectInput = (_props: { source: string; choices: { id: string; name: string }[] }) => null;
const NumberInput = (_props: { source: string }) => null;

// A form input like react-admin's: real useInput, `name` set to the source.
const TextInput = (props: InputProps & { label?: string }) => {
  const { field, id } = useInput(props);
  return (
    <div>
      <label htmlFor={id}>{props.label ?? props.source}</label>
      <input id={id} {...field} value={(field.value as string | undefined) ?? ''} />
    </div>
  );
};

const orders: RaRecord[] = Array.from({ length: 30 }, (_, index) => ({
  id: index + 1,
  reference: `REF${String(index + 1).padStart(4, '0')}`,
  status: ['ordered', 'delivered', 'cancelled'][index % 3],
  total: 100 + index * 25,
}));
const customers: RaRecord[] = [{ id: 7, first_name: 'Ada', email: 'ada@example.com' }];

const definitions: ResourceDefinitions = {
  orders: { name: 'orders', hasList: true, hasEdit: true },
  customers: { name: 'customers', hasList: true, hasEdit: true, hasCreate: true },
};

const config: AgentToolsConfig = {
  resources: { orders: true, customers: { write: 'fill' } },
};

const orderFilters = [
  <SelectInput
    key="status"
    source="status"
    choices={[
      { id: 'ordered', name: 'Ordered' },
      { id: 'delivered', name: 'Delivered' },
      { id: 'cancelled', name: 'Cancelled' },
    ]}
  />,
  <NumberInput key="total" source="total_gte" />,
];

let modelContext: FakeModelContext;
let list: ListControllerResult | undefined;
let form: UseFormReturn<FieldValues> | undefined;

const ListProbe = () => {
  const context = useListContext();
  useLayoutEffect(() => {
    list = context;
  });
  return null;
};

const FormProbe = () => {
  const methods = useFormContext();
  useLayoutEffect(() => {
    form = methods;
  });
  return null;
};

const CustomerForm = ({ record, withTools }: { record?: RaRecord; withTools: boolean }) => (
  <ResourceContextProvider value="customers">
    <RecordContextProvider value={record}>
      <Form {...(record ? { record } : {})} onSubmit={() => undefined}>
        {withTools ? <AgentFormTools /> : null}
        <FormProbe />
        <TextInput source="first_name" validate={required()} />
        <TextInput source="email" />
      </Form>
    </RecordContextProvider>
  </ResourceContextProvider>
);

const CustomerEdit = ({ id }: { id: string }) => {
  const record = customers.find((customer) => String(customer.id) === id);
  return record ? <CustomerForm key={id} record={record} withTools /> : null;
};

/**
 * Renders the page for the current path. (ra-core's router comes from its own
 * copy of react-router, so the test can't use react-router's <Routes>.)
 */
const Pages = ({ pages }: { pages: (path: string) => ReactNode }) => {
  const { pathname } = useLocation();
  return <>{pages(pathname)}</>;
};

beforeEach(() => {
  modelContext = installFakeModelContext();
  list = undefined;
  form = undefined;
});

afterEach(() => {
  cleanup();
  removeModelContext();
  vi.useRealTimers();
});

function setup(
  options: {
    config?: AgentToolsConfig;
    rule?: AccessRule;
    initialPath?: string;
    /** Render the new customer form without AgentFormTools. */
    createWithoutTools?: boolean;
  } = {},
) {
  const data = createFakeDataProvider({ orders, customers });
  const auth = createFakeAuthProvider(options.rule);
  const harness = renderInAdmin(
    <>
      <AgentTools config={options.config ?? config} />
      <Pages
        pages={(path) => {
          if (path === '/orders') {
            return (
              <ListBase
                resource="orders"
                perPage={10}
                sort={{ field: 'id', order: 'ASC' }}
                filterDefaultValues={{ status: 'ordered' }}
              >
                <AgentListTools
                  filters={orderFilters}
                  filterDefaultValues={{ status: 'ordered' }}
                />
                <ListProbe />
              </ListBase>
            );
          }
          if (path === '/customers/create') {
            return <CustomerForm withTools={!options.createWithoutTools} />;
          }
          const edit = /^\/customers\/([^/]+)$/.exec(path);
          if (edit) return <CustomerEdit id={edit[1]!} />;
          return <div>Dashboard</div>;
        }}
      />
    </>,
    {
      dataProvider: data.dataProvider,
      authProvider: auth.authProvider,
      definitions,
      initialPath: options.initialPath ?? '/',
    },
  );
  return { ...data, ...auth, ...harness };
}

async function openRegistered() {
  await waitFor(() => expect(modelContext.toolNames()).toContain('records_open'));
}

function openSchema(name = 'records_open') {
  return modelContext.tools.get(name)?.inputSchema as {
    properties: Record<string, { type?: unknown; properties?: Record<string, unknown> }>;
  };
}

type OpenResult = {
  opened?: string;
  path?: string;
  alreadyOpen?: boolean;
  list?: {
    filter?: Record<string, unknown>;
    sort?: { field: string; order: string };
    total?: number;
    returned?: number;
    hasMore?: boolean;
    truncated?: string;
    data?: RaRecord[];
    error?: { code: string; message: string };
  };
  form?: {
    filled?: string[];
    saved?: boolean;
    values?: Record<string, unknown>;
    error?: { code: string; message: string };
  };
  error?: { code: string; message: string };
};

async function open(input: Record<string, unknown>): Promise<OpenResult> {
  return (await modelContext.call('records_open', input)) as OpenResult;
}

describe('records_open: input schema and hints', () => {
  it('takes filter and sort for resources with a list, and values only for fillable ones', async () => {
    setup();
    await openRegistered();
    const schema = openSchema();
    expect(Object.keys(schema.properties).sort()).toEqual([
      'filter',
      'id',
      'page',
      'resource',
      'sort',
      'values',
    ]);
    const description = modelContext.tools.get('records_open')?.description ?? '';
    expect(description).toMatch(/With filter or sort, it also filters or sorts the list/);
    expect(description).toMatch(/With values, it also fills the form/);
  });

  it('gives values only to resources with write: fill, per resource', async () => {
    setup({ config: { ...config, toolLayout: 'per-resource' } });
    await waitFor(() => expect(modelContext.toolNames()).toContain('customers_open'));
    await waitFor(() => expect(modelContext.toolNames()).toContain('orders_open'));
    expect(Object.keys(openSchema('orders_open').properties).sort()).toEqual([
      'filter',
      'id',
      'page',
      'sort',
    ]);
    expect(openSchema('customers_open').properties.values).toBeDefined();
  });

  it('drops the read-only hint once the tool can fill a form', async () => {
    setup({ config: { ...config, toolLayout: 'per-resource' } });
    await waitFor(() => expect(modelContext.toolNames()).toContain('customers_open'));
    expect(modelContext.tools.get('customers_open')?.annotations).toEqual({
      untrustedContentHint: true,
    });
    expect(modelContext.tools.get('orders_open')?.annotations).toEqual({
      readOnlyHint: true,
      untrustedContentHint: true,
    });
  });

  it('keeps the generic tool read-only only when no resource can be filled', async () => {
    setup();
    await openRegistered();
    expect(modelContext.tools.get('records_open')?.annotations).toEqual({
      untrustedContentHint: true,
    });
    cleanup();
    setup({ config: { resources: { orders: { untrustedContent: false }, customers: false } } });
    await openRegistered();
    expect(modelContext.tools.get('records_open')?.annotations).toEqual({ readOnlyHint: true });
  });
});

describe('records_open: opening a list with filter and sort', () => {
  it('opens the list, then filters and sorts it on screen', async () => {
    const harness = setup();
    await openRegistered();
    const result = await open({
      resource: 'orders',
      page: 'list',
      filter: { status: 'delivered', total_gte: 500 },
      sort: { field: 'total', order: 'DESC' },
    });
    expect(harness.location.pathname).toBe('/orders');
    expect(result.opened).toBe('list');
    expect(result.list?.filter).toEqual({ status: 'delivered', total_gte: 500 });
    expect(result.list?.sort).toEqual({ field: 'total', order: 'DESC' });
    const rows = result.list?.data ?? [];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.status === 'delivered' && Number(row.total) >= 500)).toBe(true);
    const totals = rows.map((row) => Number(row.total));
    expect(totals).toEqual([...totals].sort((a, b) => b - a));
    // The user sees the same list.
    expect(list?.filterValues).toEqual({ status: 'delivered', total_gte: 500 });
    expect(list?.sort).toEqual({ field: 'total', order: 'DESC' });
  });

  it("replaces the list's filters, keeping its defaults for keys not given", async () => {
    setup({ initialPath: '/orders' });
    await waitFor(() => expect(modelContext.toolNames()).toContain('list_filter'));
    await modelContext.call('list_filter', { set: { total_gte: 700 } });
    const result = await open({ resource: 'orders', page: 'list', filter: { total_gte: 300 } });
    expect(result.alreadyOpen).toBe(true);
    expect(result.list?.filter).toEqual({ status: 'ordered', total_gte: 300 });
  });

  it('reports filters the list does not have, after opening it', async () => {
    const harness = setup();
    await openRegistered();
    const result = await open({ resource: 'orders', page: 'list', filter: { colour: 'red' } });
    expect(harness.location.pathname).toBe('/orders');
    expect(result.list?.error?.code).toBe('invalid_input');
  });

  it('keeps the result within maxBytes, dropping rows first', async () => {
    setup({ config: { ...config, maxBytes: 600 } });
    await openRegistered();
    const result = await open({ resource: 'orders', page: 'list', filter: { status: 'ordered' } });
    expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThanOrEqual(600);
    expect(result.opened).toBe('list');
    expect(result.list?.truncated).toBe('maxBytes');
    expect(result.list?.hasMore).toBe(true);
    expect(result.list?.returned).toBe(result.list?.data?.length);
  });
});

describe('records_open: opening a form with values', () => {
  it('opens the new record form from another page and fills it, without saving', async () => {
    const harness = setup({ initialPath: '/orders' });
    await openRegistered();
    const result = await open({
      resource: 'customers',
      page: 'create',
      values: { first_name: 'Maria', email: 'maria@example.com' },
    });
    expect(harness.location.pathname).toBe('/customers/create');
    expect(result.opened).toBe('create');
    expect(result.form?.filled).toEqual(['first_name', 'email']);
    expect(result.form?.saved).toBe(false);
    expect(form?.getValues()).toMatchObject({ first_name: 'Maria', email: 'maria@example.com' });
    await waitFor(() =>
      expect(harness.container.querySelector<HTMLInputElement>('input[name="email"]')?.value).toBe(
        'maria@example.com',
      ),
    );
  });

  it('fills the edit form of the record it opened', async () => {
    const harness = setup();
    await openRegistered();
    const result = await open({
      resource: 'customers',
      page: 'edit',
      id: '7',
      values: { email: 'ada@lovelace.example' },
    });
    expect(harness.location.pathname).toBe('/customers/7');
    expect(result.form?.values).toMatchObject({ first_name: 'Ada', email: 'ada@lovelace.example' });
  });

  it('fills the form already on screen without navigating', async () => {
    setup({ initialPath: '/customers/create' });
    await waitFor(() => expect(modelContext.toolNames()).toContain('form_fill'));
    await modelContext.call('form_fill', { values: { first_name: 'Grace' } });
    const result = await open({
      resource: 'customers',
      page: 'create',
      values: { email: 'grace@example.com' },
    });
    expect(result.alreadyOpen).toBe(true);
    expect(form?.getValues()).toMatchObject({ first_name: 'Grace', email: 'grace@example.com' });
  });

  it('reports values the form does not take, after opening it', async () => {
    const harness = setup();
    await openRegistered();
    const result = await open({
      resource: 'customers',
      page: 'create',
      values: { password: 'hunter2' },
    });
    expect(harness.location.pathname).toBe('/customers/create');
    expect(result.form?.error?.code).toBe('invalid_input');
    expect(form?.getValues('password')).toBeUndefined();
  });

  it('says so when the page has no form tools', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const harness = setup({ createWithoutTools: true });
    await openRegistered();
    const pending = open({ resource: 'customers', page: 'create', values: { first_name: 'X' } });
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    const result = await pending;
    expect(harness.location.pathname).toBe('/customers/create');
    expect(result.form?.error?.code).toBe('unavailable');
    expect(form?.getValues('first_name')).toBeUndefined();
  });
});

describe('records_open: refusals', () => {
  it('rejects filter, sort and values on pages that do not take them, without navigating', async () => {
    const harness = setup();
    await openRegistered();
    for (const input of [
      { resource: 'customers', page: 'list', values: { first_name: 'X' } },
      { resource: 'customers', page: 'create', filter: { q: 'x' } },
      { resource: 'orders', page: 'edit', id: 1, sort: { field: 'id' } },
    ]) {
      expect((await open(input)).error?.code).toBe('invalid_input');
    }
    // orders has no write: 'fill', so its own schema has no values.
    expect(
      (await open({ resource: 'orders', page: 'edit', id: 1, values: { status: 'x' } })).error
        ?.code,
    ).toBe('invalid_input');
    expect(harness.location.pathname).toBe('/');
  });

  it('refuses a page the user lost access to, before navigating or filling', async () => {
    const harness = setup();
    await openRegistered();
    harness.setRule(({ action, resource }) => !(resource === 'customers' && action === 'create'));
    const result = await open({
      resource: 'customers',
      page: 'create',
      values: { first_name: 'X' },
    });
    expect(result.error?.code).toBe('forbidden');
    expect(harness.location.pathname).toBe('/');
  });

  it('fills nothing in a record the user may not edit', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const harness = setup({
      rule: ({ action, record }) => !(action === 'edit' && record?.id === 7),
    });
    await openRegistered();
    const pending = open({
      resource: 'customers',
      page: 'edit',
      id: 7,
      values: { email: 'x@example.com' },
    });
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    const result = await pending;
    // The form never gets tools for a record the user may not edit.
    expect(harness.location.pathname).toBe('/customers/7');
    expect(result.form?.error?.code).toBe('unavailable');
    expect(form?.getValues('email')).toBe('ada@example.com');
  });

  it('still refuses to leave a form with unsaved changes', async () => {
    const harness = setup({ initialPath: '/customers/create' });
    await waitFor(() => expect(modelContext.toolNames()).toContain('form_fill'));
    await modelContext.call('form_fill', { values: { first_name: 'Grace' } });
    await settle();
    const result = await open({ resource: 'orders', page: 'list', filter: { total_gte: 500 } });
    expect(result.error?.code).toBe('unsaved_changes');
    expect(harness.location.pathname).toBe('/customers/create');
  });
});
