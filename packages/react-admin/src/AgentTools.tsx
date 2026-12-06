import { fieldNameWords, getModelContext, registerTool } from '@ra-webmcp/core';
import {
  useAuthProvider,
  useCreatePath,
  useDataProvider,
  useGetResourceLabel,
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
import { prepareResourceTools, type CanAccess, type ResourceToolDeps } from './resourceTools.js';

export interface AgentToolsProps {
  config: AgentToolsConfig;
}

/**
 * Registers WebMCP resource tools for the app: `{resource}_search`,
 * `{resource}_get` and `{resource}_open` for every resource listed in
 * `config.resources` that the current user may access.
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
  const createPath = useCreatePath();
  const getResourceLabel = useGetResourceLabel();

  // Values that may change identity on every render are read through a ref,
  // so they don't re-register tools.
  const latest = useRef({ config, navigate, createPath, getResourceLabel, definitions });
  useLayoutEffect(() => {
    latest.current = { config, navigate, createPath, getResourceLabel, definitions };
  });

  const key = configKey(config);
  const definitionsKey = useMemo(() => resourceDefinitionsKey(definitions), [definitions]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const { config: currentConfig } = latest.current;

    const canAccess: CanAccess = async ({ action, resource, record, signal: callSignal }) => {
      if (!authProvider?.canAccess) return true; // react-admin's behavior without canAccess
      return authProvider.canAccess({
        action,
        resource,
        ...(record !== undefined ? { record } : {}),
        ...(authProvider.supportAbortSignal && callSignal ? { signal: callSignal } : {}),
      });
    };
    const deps: ResourceToolDeps = {
      dataProvider,
      canAccess,
      navigate: (path) => latest.current.navigate(path),
      createPath: (params) => latest.current.createPath(params),
    };

    const register = async () => {
      const context = await getModelContext(
        currentConfig.polyfill === undefined ? {} : { polyfill: currentConfig.polyfill },
      );
      if (!context || signal.aborted) return;

      const isSensitive = resolveSensitiveMatcher(currentConfig);
      const registered = new Set<string>();
      await Promise.all(
        resolveResources(currentConfig).map(async (resource) => {
          const definition = latest.current.definitions[resource.name];
          if (!definition) return; // listed in the config but not declared as a <Resource>
          const { getResourceLabel } = latest.current;
          const label = (count: number) => resourceLabel(getResourceLabel, resource.name, count);
          let tools;
          try {
            tools = await prepareResourceTools(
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
          } catch (error) {
            if (!signal.aborted) reportProblem(error);
            return;
          }
          if (signal.aborted) return;
          for (const { tool, checkAccess } of tools) {
            if (registered.has(tool.name)) {
              reportProblem(
                new Error(
                  `ra-webmcp: two resources produce the tool name ${tool.name}; skipping one.`,
                ),
              );
              continue;
            }
            registered.add(tool.name);
            const unregister = registerTool(context, tool, {
              signal,
              checkAccess,
              resource: resource.name,
              onToolCall: (event) => latest.current.config.onToolCall?.(event),
              ...(currentConfig.exposedTo ? { exposedTo: currentConfig.exposedTo } : {}),
            });
            unregister.ready.catch((error: unknown) => {
              if (!signal.aborted) reportProblem(error);
            });
          }
        }),
      );
    };
    register().catch((error: unknown) => {
      if (!signal.aborted) reportProblem(error);
    });

    return () => controller.abort();
  }, [key, definitionsKey, dataProvider, authProvider]);

  return null;
};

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

/**
 * react-admin's translated resource label. Without translations for the
 * resource, some i18n providers return the key itself; fall back to a
 * humanized name then ("orderItems" → "Order items").
 */
function resourceLabel(
  getResourceLabel: (resource: string, count?: number) => string,
  resource: string,
  count: number,
): string {
  const label = getResourceLabel(resource, count);
  if (label && label !== `resources.${resource}.name`) return label;
  const words = fieldNameWords(resource);
  if (count === 1 && words.length > 0) {
    const last = words[words.length - 1] ?? '';
    if (last.endsWith('s') && !last.endsWith('ss')) words[words.length - 1] = last.slice(0, -1);
  }
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function reportProblem(error: unknown): void {
  if (typeof globalThis.reportError === 'function') globalThis.reportError(error);
  else console.error(error);
}
