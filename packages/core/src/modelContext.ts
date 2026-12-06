import type { WebMCP } from 'webmcp-types';

export type ModelContext = WebMCP.ModelContext;

export interface GetModelContextOptions {
  /**
   * Load `@w3c/webmcp-polyfill` when the browser has no native
   * `document.modelContext`. Default `true`.
   */
  polyfill?: boolean;
  /** The document to use. Defaults to the global `document`. For tests. */
  document?: Document;
  /** Installs the polyfill. Defaults to importing `@w3c/webmcp-polyfill`. For tests. */
  installPolyfill?: () => Promise<void>;
}

async function installW3cPolyfill(): Promise<void> {
  const { installWebMCP } = await import('@w3c/webmcp-polyfill');
  installWebMCP();
}

/**
 * Returns the page's WebMCP model context.
 *
 * Uses the browser's native `document.modelContext` when it exists. Otherwise
 * loads `@w3c/webmcp-polyfill` (only then, through a dynamic import) and
 * returns the context it installs. Resolves to `undefined` when there is no
 * document (server rendering), when the page isn't a secure context (WebMCP
 * needs HTTPS or localhost), or when `polyfill` is `false` and the browser has
 * no WebMCP.
 */
export async function getModelContext(
  options: GetModelContextOptions = {},
): Promise<ModelContext | undefined> {
  const doc = options.document ?? (typeof document === 'undefined' ? undefined : document);
  if (!doc) return undefined;
  if (doc.modelContext) return doc.modelContext;
  if (options.polyfill === false) return undefined;

  const view = doc.defaultView;
  if (!view?.isSecureContext) return undefined;

  await (options.installPolyfill ?? installW3cPolyfill)();
  return doc.modelContext ?? undefined;
}
