import { useSyncExternalStore } from 'react';

import { configKey, type AgentToolsConfig } from './config.js';

/**
 * The config of the mounted `<AgentTools>`, shared with page tools
 * (`<AgentListTools>`), which render elsewhere in the tree: `<AgentTools>`
 * sits in the layout, next to the page rather than around it.
 *
 * Subscribers are notified when the config's data changes (its `configKey`),
 * not when only its functions change, so an inline config doesn't make page
 * tools re-register on every render. `get()` always returns the latest object.
 */
interface Published {
  config: AgentToolsConfig;
  key: string;
}

let current: Published | undefined;
let version = 0;
const listeners = new Set<() => void>();

function notify(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

/** Publishes `config`. Subscribers are notified only if its data changed. */
export function publishAgentConfig(config: AgentToolsConfig): void {
  const key = configKey(config);
  const changed = current?.key !== key;
  current = { config, key };
  if (changed) notify();
}

/** Withdraws the published config, when `<AgentTools>` unmounts. */
export function withdrawAgentConfig(): void {
  if (!current) return;
  current = undefined;
  notify();
}

/** The latest published config, or undefined when no `<AgentTools>` is mounted. */
export function getAgentConfig(): AgentToolsConfig | undefined {
  return current?.config;
}

/** A number that changes whenever the published config's data changes; for effect dependencies. */
export function useAgentConfigVersion(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version,
    () => version,
  );
}

/**
 * Forms on screen with unsaved changes, reported by `<AgentFormTools>`, so
 * navigation tools can refuse to throw those changes away.
 */
const dirtyForms = new Set<symbol>();

/** Records whether the form identified by `token` has unsaved changes. */
export function setFormDirty(token: symbol, dirty: boolean): void {
  if (dirty) dirtyForms.add(token);
  else dirtyForms.delete(token);
}

/** Whether a form on screen has unsaved changes. */
export function hasUnsavedChanges(): boolean {
  return dirtyForms.size > 0;
}
