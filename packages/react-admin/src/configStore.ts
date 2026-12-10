import type { Identifier } from 'ra-core';
import { useSyncExternalStore } from 'react';

import { configKey, type AgentToolsConfig } from './config.js';
import type { PreparedTool } from './resourceTools.js';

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

/**
 * Page tools on screen (`<AgentListTools>`, `<AgentFormTools>`), so the open
 * tool can use them right after it navigates: an agent may not see tools a
 * navigation registers until its next turn.
 */
export interface PageTools {
  resource: string;
  page: 'list' | 'create' | 'edit';
  /** The record of an edit form. */
  id?: Identifier;
  tools: readonly PreparedTool[];
}

const pageTools = new Set<PageTools>();
const pageToolsListeners = new Set<() => void>();

/** Publishes page tools; returns the function that withdraws them. */
export function publishPageTools(entry: PageTools): () => void {
  pageTools.add(entry);
  for (const listener of [...pageToolsListeners]) listener();
  return () => {
    pageTools.delete(entry);
  };
}

/** The page tools on screen that match `matches`. */
export function findPageTools(matches: (entry: PageTools) => boolean): PageTools | undefined {
  return [...pageTools].find(matches);
}

/**
 * Resolves with the page tools that match, as soon as they're published, or
 * with undefined after `timeoutMs`. Rejects if `signal` aborts.
 */
export function waitForPageTools(
  matches: (entry: PageTools) => boolean,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<PageTools | undefined> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason as Error);
      return;
    }
    const found = findPageTools(matches);
    if (found) {
      resolve(found);
      return;
    }
    const cleanup = () => {
      pageToolsListeners.delete(check);
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    };
    const check = () => {
      const entry = findPageTools(matches);
      if (!entry) return;
      cleanup();
      resolve(entry);
    };
    const onAbort = () => {
      cleanup();
      reject(signal.reason as Error);
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve(undefined);
    }, timeoutMs);
    pageToolsListeners.add(check);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
