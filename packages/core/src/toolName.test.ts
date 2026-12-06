import { describe, expect, it } from 'vitest';

import { assertValidToolName, isValidToolName, toolNameSegment } from './toolName.js';

describe('tool names', () => {
  it('accepts 1 to 128 ASCII letters, digits, _, - and .', () => {
    expect(isValidToolName('orders_search')).toBe(true);
    expect(isValidToolName('a.b-c_D9')).toBe(true);
    expect(isValidToolName('a'.repeat(128))).toBe(true);
  });

  it('rejects anything else', () => {
    for (const name of ['', 'a'.repeat(129), 'orders search', 'commandes_é', 'a/b', 'a:b']) {
      expect(isValidToolName(name)).toBe(false);
      expect(() => assertValidToolName(name)).toThrow(TypeError);
    }
  });
});

describe('toolNameSegment', () => {
  it.each([
    ['orders', 'orders'],
    ['auditLogs', 'audit_logs'],
    ['order-items', 'order_items'],
    ['Customers', 'customers'],
    ['admin/users', 'admin_users'],
    ['  weird__name  ', 'weird_name'],
    ['café', 'cafe'],
    ['v2Products', 'v2_products'],
  ])('%s → %s', (input, expected) => {
    expect(toolNameSegment(input)).toBe(expected);
  });
});
