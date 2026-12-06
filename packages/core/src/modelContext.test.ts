import { describe, expect, it, vi } from 'vitest';

import { getModelContext } from './modelContext.js';
import { createFakeModelContext } from './testing.js';

function fakeDocument({
  modelContext,
  secure = true,
}: { modelContext?: unknown; secure?: boolean } = {}) {
  return {
    modelContext,
    defaultView: { isSecureContext: secure },
  } as unknown as Document & { modelContext?: unknown };
}

describe('getModelContext', () => {
  it('returns the native modelContext without loading the polyfill', async () => {
    const native = createFakeModelContext();
    const installPolyfill = vi.fn(() => Promise.resolve());
    const result = await getModelContext({
      document: fakeDocument({ modelContext: native }),
      installPolyfill,
    });
    expect(result).toBe(native);
    expect(installPolyfill).not.toHaveBeenCalled();
  });

  it('loads the polyfill only when modelContext is missing', async () => {
    const doc = fakeDocument();
    const polyfilled = createFakeModelContext();
    const installPolyfill = vi.fn(() => {
      (doc as { modelContext?: unknown }).modelContext = polyfilled;
      return Promise.resolve();
    });
    expect(await getModelContext({ document: doc, installPolyfill })).toBe(polyfilled);
    expect(installPolyfill).toHaveBeenCalledTimes(1);
  });

  it('returns undefined when polyfill is disabled', async () => {
    const installPolyfill = vi.fn(() => Promise.resolve());
    expect(
      await getModelContext({ document: fakeDocument(), polyfill: false, installPolyfill }),
    ).toBeUndefined();
    expect(installPolyfill).not.toHaveBeenCalled();
  });

  it('returns undefined outside a secure context, without loading the polyfill', async () => {
    const installPolyfill = vi.fn(() => Promise.resolve());
    expect(
      await getModelContext({ document: fakeDocument({ secure: false }), installPolyfill }),
    ).toBeUndefined();
    expect(installPolyfill).not.toHaveBeenCalled();
  });

  it('returns undefined without a document (server rendering)', async () => {
    expect(typeof document).toBe('undefined');
    expect(await getModelContext()).toBeUndefined();
  });

  it('returns undefined when the polyfill installs nothing', async () => {
    expect(
      await getModelContext({ document: fakeDocument(), installPolyfill: () => Promise.resolve() }),
    ).toBeUndefined();
  });
});
