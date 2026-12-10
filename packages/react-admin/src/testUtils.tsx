import { createFakeModelContext, type FakeModelContext } from '@ra-webmcp/core/testing';
import { act, render } from '@testing-library/react';
import {
  CoreAdminContext,
  memoryStore,
  ResourceDefinitionContextProvider,
  TestMemoryRouter,
  type AuthProvider,
  type DataProvider,
  type I18nProvider,
  type RaRecord,
  type ResourceDefinitions,
} from 'ra-core';
import type { ReactNode } from 'react';
import { vi } from 'vitest';

type Database = Record<string, RaRecord[]>;

/**
 * An in-memory data provider with the filter conventions of react-admin's
 * fake REST provider: exact matches, `_gte`/`_lte` suffixes and `q`.
 */
export function createFakeDataProvider(db: Database) {
  const getList = vi.fn((resource: string, params: Parameters<DataProvider['getList']>[1]) => {
    let rows = [...(db[resource] ?? [])];
    for (const [key, value] of Object.entries(params.filter as Record<string, unknown>)) {
      if (key === 'q') {
        const needle = String(value).toLowerCase();
        rows = rows.filter((row) =>
          Object.values(row).some((v) => typeof v === 'string' && v.toLowerCase().includes(needle)),
        );
      } else if (key.endsWith('_gte')) {
        const field = key.slice(0, -4);
        rows = rows.filter((row) => (row[field] as number | string) >= (value as number | string));
      } else if (key.endsWith('_lte')) {
        const field = key.slice(0, -4);
        rows = rows.filter((row) => (row[field] as number | string) <= (value as number | string));
      } else {
        rows = rows.filter((row) => row[key] === value);
      }
    }
    const { field, order } = params.sort ?? { field: 'id', order: 'ASC' };
    rows.sort((a, b) => {
      const [x, y] = [a[field] as number | string, b[field] as number | string];
      const cmp = x < y ? -1 : x > y ? 1 : 0;
      return order === 'DESC' ? -cmp : cmp;
    });
    const { page, perPage } = params.pagination ?? { page: 1, perPage: 10 };
    return Promise.resolve({
      data: rows.slice((page - 1) * perPage, page * perPage),
      total: rows.length,
    });
  });
  const getOne = vi.fn((resource: string, params: { id: unknown }) => {
    const record = (db[resource] ?? []).find((row) => row.id === params.id);
    if (!record) return Promise.reject(Object.assign(new Error('Not Found'), { status: 404 }));
    return Promise.resolve({ data: record });
  });
  const unsupported = () => Promise.reject(new Error('not used in these tests'));
  const dataProvider = {
    getList,
    getOne,
    getMany: unsupported,
    getManyReference: unsupported,
    create: unsupported,
    update: unsupported,
    updateMany: unsupported,
    delete: unsupported,
    deleteMany: unsupported,
  } as unknown as DataProvider;
  return { dataProvider, getList, getOne };
}

export type AccessRule = (params: {
  action: string;
  resource: string;
  record?: RaRecord;
}) => boolean;

/** An auth provider whose `canAccess` answers with `rule`, which tests can swap. */
export function createFakeAuthProvider(initialRule: AccessRule = () => true) {
  let rule = initialRule;
  const canAccess = vi.fn((params: { action: string; resource: string; record?: RaRecord }) =>
    Promise.resolve(rule(params)),
  );
  const authProvider: AuthProvider = {
    login: () => Promise.resolve(),
    logout: () => Promise.resolve(),
    checkAuth: () => Promise.resolve(),
    checkError: () => Promise.resolve(),
    canAccess: canAccess as unknown as AuthProvider['canAccess'],
  };
  return {
    authProvider,
    canAccess,
    setRule: (next: AccessRule) => {
      rule = next;
    },
  };
}

/** Installs a fake `document.modelContext` and returns it. */
export function installFakeModelContext(): FakeModelContext {
  const modelContext = createFakeModelContext();
  Object.defineProperty(document, 'modelContext', { value: modelContext, configurable: true });
  return modelContext;
}

export function removeModelContext(): void {
  Object.defineProperty(document, 'modelContext', { value: undefined, configurable: true });
}

interface HarnessOptions {
  dataProvider: DataProvider;
  authProvider?: AuthProvider;
  definitions: ResourceDefinitions;
  /** Where the router starts. Default `/`. */
  initialPath?: string;
  i18nProvider?: I18nProvider;
}

/** Renders children inside react-admin's contexts and a memory router; tracks the location. */
export function renderInAdmin(children: ReactNode, options: HarnessOptions) {
  const location = { pathname: options.initialPath ?? '/' };
  const store = memoryStore();
  const wrap = (node: ReactNode) => (
    <TestMemoryRouter
      initialEntries={[options.initialPath ?? '/']}
      locationCallback={(l) => (location.pathname = l.pathname)}
    >
      <CoreAdminContext
        // Each render gets its own store: the default localStorage store
        // would carry state (the locale, say) into later tests.
        store={store}
        dataProvider={options.dataProvider}
        {...(options.authProvider ? { authProvider: options.authProvider } : {})}
        {...(options.i18nProvider ? { i18nProvider: options.i18nProvider } : {})}
      >
        <ResourceDefinitionContextProvider definitions={options.definitions}>
          {node}
        </ResourceDefinitionContextProvider>
      </CoreAdminContext>
    </TestMemoryRouter>
  );
  const utils = render(wrap(children));
  return {
    ...utils,
    location,
    rerenderWith: (node: ReactNode) => utils.rerender(wrap(node)),
  };
}

/** Lets pending promises and effects run. */
export async function settle(ms = 30): Promise<void> {
  await act(() => new Promise((resolve) => setTimeout(resolve, ms)));
}
