import { getModelContext, registerTool } from '@ra-webmcp/core';
import { useAuthProvider, useFilterContext, useGetResourceLabel, useListContext } from 'ra-core';
import {
  isValidElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { resolveMaxBytes, resolveResources, resolveSensitiveMatcher } from './config.js';
import { getAgentConfig, publishPageTools, useAgentConfigVersion } from './configStore.js';
import { inferFields } from './fields.js';
import { baseFieldName, describeFilterInputs } from './listFilters.js';
import { prepareListTools, type ListToolDeps, type ListView } from './listTools.js';
import { canAccessWith, reportProblem, resourceLabel } from './shared.js';

export interface AgentListToolsProps {
  /**
   * The list's filter inputs: the same elements you pass to `<List filters>`.
   * react-admin only provides them through `FilterContext` inside the list's
   * toolbar, so pass them here when `<AgentListTools>` is a child of `<List>`.
   */
  filters?: readonly ReactNode[];
  /**
   * The list's default filters: the same object you pass to
   * `<List filterDefaultValues>`. react-admin doesn't expose it to children,
   * so pass it here for `list_filter`'s `clear` to restore it (such as a
   * status set by tabs). Default: none, so `clear` removes every filter.
   */
  filterDefaultValues?: Record<string, unknown>;
}

/** How long a list tool waits for the list to show its change before returning anyway. */
const WAIT_MS = 10_000;

/**
 * Registers WebMCP tools that drive the list on screen: `list_filter`,
 * `list_sort`, `list_page` and `list_select`. Put it inside a react-admin
 * list (`<List>`, `<ListBase>`), for example as its first child.
 *
 * The tools exist only while the list is mounted, only while an
 * `<AgentTools>` is mounted whose `config.resources` lists the resource, and
 * only if the user may `list` it (checked again on every call). The config's
 * `fields`, `filters`, `maxRows`, sensitive fields and `onToolCall` apply.
 *
 * Tool names are fixed, so only one list per page can have them.
 */
export const AgentListTools = ({
  filters,
  filterDefaultValues,
}: AgentListToolsProps = {}): null => {
  const list = useListContext();
  const filterContext = useFilterContext();
  const authProvider = useAuthProvider();
  const getResourceLabel = useGetResourceLabel();
  const configVersion = useAgentConfigVersion();

  const inputs = filters ?? filterContext;
  const latest = useRef<{
    list: ListView;
    inputs: typeof inputs;
    getResourceLabel: typeof getResourceLabel;
    filterDefaultValues: typeof filterDefaultValues;
  }>({ list, inputs, getResourceLabel, filterDefaultValues });
  const waiters = useRef(new Set<() => void>());
  useLayoutEffect(() => {
    latest.current = { list, inputs, getResourceLabel, filterDefaultValues };
    for (const check of [...waiters.current]) check();
  });

  // Register once the list has loaded, so fields can be inferred from its records.
  const resource = list.resource;
  // (Derived state stored during render: https://react.dev/reference/react/useState#storing-information-from-previous-renders)
  const [loadedResource, setLoadedResource] = useState<string>();
  if (!list.isPending && loadedResource !== resource) setLoadedResource(resource);
  const loaded = loadedResource === resource;
  const inputsKey = filterInputsKey(inputs);

  useEffect(() => {
    if (!loaded) return;
    const controller = new AbortController();
    const { signal } = controller;
    const config = getAgentConfig();

    // Page tools need an <AgentTools> config: its allowlist is the only way to opt in.
    if (!config) return;
    const resourceConfig = resolveResources(config).find(
      (candidate) => candidate.name === resource,
    );
    if (!resourceConfig) return; // not in the allowlist
    const rc = resourceConfig;
    const isSensitive = resolveSensitiveMatcher(config);
    const configured = rc.fields ? new Set(['id', ...rc.fields]) : undefined;
    const fields = inferFields(latest.current.list.data ?? [], isSensitive).filter(
      (field) => !configured || configured.has(field.name),
    );
    const isAllowedKey = (key: string) => {
      if (key === 'q') return !isSensitive(key);
      const base = baseFieldName(key);
      return !isSensitive(key) && !isSensitive(base) && (!configured || configured.has(base));
    };
    const filterKeys = describeFilterInputs(latest.current.inputs, {
      fields,
      extra: rc.filters,
      isAllowed: isAllowedKey,
    });

    const canAccess = canAccessWith(authProvider);
    const deps: ListToolDeps = {
      getList: () => latest.current.list,
      waitForList: (until, callSignal) =>
        waitFor(waiters.current, () => latest.current.list, until, callSignal),
      canAccess,
      defaultFilters: () => ({ ...latest.current.filterDefaultValues }),
    };

    const register = async () => {
      const context = await getModelContext(
        config.polyfill === undefined ? {} : { polyfill: config.polyfill },
      );
      if (!context || signal.aborted) return;
      if (!(await canAccess({ action: 'list', resource, signal })) || signal.aborted) return;
      const tools = prepareListTools(
        {
          resource: rc,
          label: rc.label ?? resourceLabel(latest.current.getResourceLabel, resource, 2),
          filterKeys,
          fields,
          maxBytes: resolveMaxBytes(config),
          sensitiveFields: config.sensitiveFields ?? isSensitive,
        },
        deps,
      );
      for (const { tool, checkAccess } of tools) {
        const unregister = registerTool(context, tool, {
          signal,
          checkAccess,
          resource,
          onToolCall: (event) => getAgentConfig()?.onToolCall?.(event),
          ...(config.exposedTo ? { exposedTo: config.exposedTo } : {}),
        });
        unregister.ready.catch((error: unknown) => {
          if (!signal.aborted) reportProblem(error);
        });
      }
      // For the open tool, which can filter and sort this list right after opening it.
      const withdraw = publishPageTools({ resource, page: 'list', tools });
      signal.addEventListener('abort', withdraw, { once: true });
    };
    register().catch((error: unknown) => {
      if (!signal.aborted) reportProblem(error);
    });

    return () => controller.abort();
  }, [loaded, resource, inputsKey, configVersion, authProvider]);

  return null;
};

function waitFor(
  waiters: Set<() => void>,
  getList: () => ListView,
  until: (list: ListView) => boolean,
  signal: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason as Error);
      return;
    }
    if (until(getList())) {
      resolve(true);
      return;
    }
    const cleanup = () => {
      waiters.delete(check);
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    };
    const check = () => {
      if (until(getList())) {
        cleanup();
        resolve(true);
      }
    };
    const onAbort = () => {
      cleanup();
      reject(signal.reason as Error);
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve(false);
    }, WAIT_MS);
    waiters.add(check);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Changes when the filter inputs change in a way that affects the tools' schemas. */
function filterInputsKey(inputs: readonly ReactNode[] | undefined): string {
  return JSON.stringify(
    (inputs ?? []).map((input) => {
      if (!isValidElement<Record<string, unknown>>(input)) return null;
      const { source, label, reference, choices, optionValue, alwaysOn } = input.props;
      const type = input.type as { displayName?: unknown; name?: unknown } | string;
      const name = typeof type === 'string' ? type : (type.displayName ?? type.name);
      return [
        source,
        typeof label === 'string' ? label : null,
        reference,
        choices,
        optionValue,
        alwaysOn,
        name,
      ];
    }),
    (_key, value: unknown) =>
      typeof value === 'function' || isValidElement(value) ? undefined : value,
  );
}
