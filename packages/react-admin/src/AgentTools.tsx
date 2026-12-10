import { getModelContext, registerTool, type RegisterToolOptions } from '@ra-webmcp/core';
import {
  useAuthProvider,
  useCreatePath,
  useDataProvider,
  useGetResourceLabel,
  useLocation,
  useNavigate,
  useResourceDefinitions,
  type ResourceDefinition,
} from 'ra-core';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';

import {
  configKey,
  resolveMaxBytes,
  resolveResources,
  resolveSensitiveMatcher,
  type AgentToolsConfig,
} from './config.js';
import {
  hasUnsavedChanges,
  publishAgentConfig,
  waitForPageTools,
  withdrawAgentConfig,
} from './configStore.js';
import { combineResourceTools, type ResourceTools } from './genericTools.js';
import { prepareResourceTools, type PreparedTool, type ResourceToolDeps } from './resourceTools.js';
import { canAccessWith, reportProblem, resourceLabel } from './shared.js';

/** How long the open tool waits for a page's tools to apply filters or values. */
const PAGE_TOOLS_WAIT_MS = 5_000;

export interface AgentToolsProps {
  config: AgentToolsConfig;
}

/**
 * Registers WebMCP resource tools for the resources listed in
 * `config.resources` that the current user may access: `records_search`,
 * `records_get` and `records_open` with a `resource` argument, or with
 * `toolLayout: 'per-resource'`, `{resource}_search`, `{resource}_get` and
 * `{resource}_open` for each resource.
 *
 * Put it in the app's layout, inside react-admin's contexts. Tools are
 * unregistered when the component unmounts, and re-registered when the
 * config's data, the resources, the data provider or the auth provider change.
 */
export const AgentTools = ({ config }: AgentToolsProps): null => {
  const definitions = useResourceDefinitions();
  const dataProvider = useDataProvider();
  const authProvider = useAuthProvider();
  const navigate = useNavigate();
  const location = useLocation();
  const createPath = useCreatePath();
  const getResourceLabel = useGetResourceLabel();

  // Values that may change identity on every render are read through a ref,
  // so they don't re-register tools.
  const latest = useRef({ config, navigate, createPath, getResourceLabel, definitions, location });
  useLayoutEffect(() => {
    latest.current = { config, navigate, createPath, getResourceLabel, definitions, location };
    // Shared with page tools; subscribers are only notified when the config's data changes.
    publishAgentConfig(config);
  });
  useLayoutEffect(() => withdrawAgentConfig, []);

  const key = configKey(config);
  const definitionsKey = useMemo(() => resourceDefinitionsKey(definitions), [definitions]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const { config: currentConfig } = latest.current;

    const deps: ResourceToolDeps = {
      dataProvider,
      canAccess: canAccessWith(authProvider),
      navigate: (path) => latest.current.navigate(path),
      createPath: (params) => latest.current.createPath(params),
      hasUnsavedChanges,
      currentPath: () => latest.current.location.pathname,
      waitForPageTools: (matches, callSignal) =>
        waitForPageTools(matches, PAGE_TOOLS_WAIT_MS, callSignal),
    };

    const register = async () => {
      const context = await getModelContext(
        currentConfig.polyfill === undefined ? {} : { polyfill: currentConfig.polyfill },
      );
      if (!context || signal.aborted) return;

      const isSensitive = resolveSensitiveMatcher(currentConfig);
      const prepared = await Promise.all(
        resolveResources(currentConfig).map(async (resource): Promise<ResourceTools | null> => {
          const definition = latest.current.definitions[resource.name];
          if (!definition) return null; // listed in the config but not declared as a <Resource>
          const { getResourceLabel } = latest.current;
          const label = (count: number) => resourceLabel(getResourceLabel, resource.name, count);
          try {
            const tools = await prepareResourceTools(
              {
                resource,
                definition,
                label: resource.label ?? label(2),
                singularLabel: resource.label ?? label(1),
                maxBytes: resolveMaxBytes(currentConfig),
                sensitiveFields: currentConfig.sensitiveFields ?? isSensitive,
                isSensitive,
              },
              deps,
              signal,
            );
            return { resource: resource.name, toolPrefix: resource.toolPrefix, tools };
          } catch (error) {
            if (!signal.aborted) reportProblem(error);
            return null;
          }
        }),
      );
      if (signal.aborted) return;

      const resources = prepared.filter((item): item is ResourceTools => item !== null);
      const toRegister: { prepared: PreparedTool; resource: RegisterToolOptions['resource'] }[] =
        currentConfig.toolLayout === 'per-resource'
          ? resources.flatMap(({ resource, tools }) =>
              tools.map((item) => ({ prepared: item, resource })),
            )
          : combineResourceTools(resources).map((item) => ({
              prepared: item,
              resource: resourceFromInput,
            }));

      const registered = new Set<string>();
      for (const { prepared: item, resource } of toRegister) {
        const { tool, checkAccess } = item;
        if (registered.has(tool.name)) {
          reportProblem(
            new Error(`ra-webmcp: two resources produce the tool name ${tool.name}; skipping one.`),
          );
          continue;
        }
        registered.add(tool.name);
        const unregister = registerTool(context, tool, {
          signal,
          checkAccess,
          resource,
          onToolCall: (event) => latest.current.config.onToolCall?.(event),
          ...(currentConfig.exposedTo ? { exposedTo: currentConfig.exposedTo } : {}),
        });
        unregister.ready.catch((error: unknown) => {
          if (!signal.aborted) reportProblem(error);
        });
      }
    };
    register().catch((error: unknown) => {
      if (!signal.aborted) reportProblem(error);
    });

    return () => controller.abort();
  }, [key, definitionsKey, dataProvider, authProvider]);

  return null;
};

/** The resource a generic tool's call is about, for `onToolCall`. */
function resourceFromInput(input: unknown): string | undefined {
  const resource = (input as { resource?: unknown } | null)?.resource;
  return typeof resource === 'string' ? resource : undefined;
}

/** Changes when a resource is added or removed, or gains or loses a view. */
function resourceDefinitionsKey(definitions: Record<string, ResourceDefinition>): string {
  return Object.values(definitions)
    .map(
      (definition) =>
        `${definition.name}:${[
          definition.hasList,
          definition.hasShow,
          definition.hasEdit,
          definition.hasCreate,
        ]
          .map(Number)
          .join('')}`,
    )
    .sort()
    .join(',');
}
