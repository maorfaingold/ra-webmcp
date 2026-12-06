import { describe, expect, it } from 'vitest';

import { configKey, resolveResources, resolveSensitiveMatcher } from './config.js';

describe('resolveResources', () => {
  it('keeps listed resources, drops false, fills defaults and sanitizes names', () => {
    expect(
      resolveResources({
        resources: {
          orders: true,
          auditLogs: false,
          'order-items': { maxRows: 5, untrustedContent: false },
        },
        maxRows: 20,
      }),
    ).toEqual([
      { name: 'orders', toolPrefix: 'orders', maxRows: 20, untrustedContent: true },
      { name: 'order-items', toolPrefix: 'order_items', maxRows: 5, untrustedContent: false },
    ]);
  });
});

describe('configKey', () => {
  it('ignores key order and functions', () => {
    const a = configKey({ resources: { a: true, b: { description: 'x' } }, maxRows: 5 });
    const b = configKey({
      maxRows: 5,
      onToolCall: () => undefined,
      resources: { b: { description: 'x' }, a: true },
    });
    expect(a).toBe(b);
  });

  it('changes with the data, including RegExp patterns', () => {
    expect(configKey({ resources: { a: true } })).not.toBe(configKey({ resources: { a: false } }));
    expect(configKey({ resources: {}, sensitiveFields: [/a/] })).not.toBe(
      configKey({ resources: {}, sensitiveFields: [/b/] }),
    );
  });
});

describe('resolveSensitiveMatcher', () => {
  it('uses the defaults, patterns or a predicate', () => {
    expect(resolveSensitiveMatcher({ resources: {} })('password')).toBe(true);
    expect(resolveSensitiveMatcher({ resources: {}, sensitiveFields: ['vat'] })('password')).toBe(
      false,
    );
    expect(resolveSensitiveMatcher({ resources: {}, sensitiveFields: () => true })('id')).toBe(
      true,
    );
  });
});
