import { describe, expect, it } from 'vitest';

import { ToolError } from './errors.js';
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_ROWS,
  byteLength,
  capRows,
  compactJson,
  itemResult,
  listResult,
  toJsonValue,
  type JsonValue,
} from './results.js';

const rows = (count: number, extra: Record<string, unknown> = {}) =>
  Array.from({ length: count }, (_, index) => ({ id: index + 1, ...extra }));

describe('toJsonValue', () => {
  it('drops sensitive fields at every depth', () => {
    const value = toJsonValue({
      id: 1,
      email: 'a@example.com',
      password: 'x',
      confirm_password: 'x',
      customer: { name: 'Ann', apiKey: 'k', cards: [{ last4: '4242', cvv: '123' }] },
      history: [{ token: 't', note: 'ok' }],
    });
    expect(value).toEqual({
      id: 1,
      email: 'a@example.com',
      customer: { name: 'Ann', cards: [{ last4: '4242' }] },
      history: [{ note: 'ok' }],
    });
  });

  it('accepts custom patterns or a predicate', () => {
    expect(toJsonValue({ vat: 'FR1', name: 'A' }, ['vat'])).toEqual({ name: 'A' });
    expect(toJsonValue({ password: 'x', name: 'A' }, ['vat'])).toEqual({
      password: 'x',
      name: 'A',
    });
    expect(toJsonValue({ a: 1, b: 2 }, (key) => key === 'b')).toEqual({ a: 1 });
  });

  it('converts values JSON cannot hold', () => {
    const circular: Record<string, unknown> = { id: 1 };
    circular.self = circular;
    expect(
      toJsonValue({
        date: new Date('2026-12-06T10:00:00Z'),
        bad: new Date('nope'),
        big: 10n,
        nan: Number.NaN,
        fn: () => 1,
        missing: undefined,
        list: [undefined, 1],
        circular,
      }),
    ).toEqual({
      date: '2026-12-06T10:00:00.000Z',
      bad: null,
      big: '10',
      nan: null,
      list: [null, 1],
      circular: { id: 1 },
    });
  });

  it('keeps shared (non-circular) references', () => {
    const shared = { id: 1 };
    expect(toJsonValue({ a: shared, b: shared })).toEqual({ a: { id: 1 }, b: { id: 1 } });
  });
});

describe('compactJson', () => {
  it('serializes without whitespace and without sensitive fields', () => {
    expect(compactJson({ a: 1, b: [1, 2], secret: 's' })).toBe('{"a":1,"b":[1,2]}');
  });
});

describe('capRows', () => {
  it('keeps at most maxRows rows, 25 by default', () => {
    expect(DEFAULT_MAX_ROWS).toBe(25);
    expect(capRows(rows(30)).rows).toHaveLength(25);
    expect(capRows(rows(30)).truncated).toBe(true);
    expect(capRows(rows(3), 5)).toEqual({ rows: rows(3), truncated: false });
  });
});

describe('listResult', () => {
  it('returns total, returned, hasMore and data', () => {
    expect(listResult(rows(2), { total: 2 })).toEqual({
      total: 2,
      returned: 2,
      hasMore: false,
      data: rows(2),
    });
    expect(listResult(rows(10), { total: 40, offset: 10 })).toMatchObject({
      total: 40,
      returned: 10,
      hasMore: true,
    });
  });

  it('uses hasNextPage when the total is unknown', () => {
    const result = listResult(rows(5), { hasNextPage: true });
    expect(result).not.toHaveProperty('total');
    expect(result.hasMore).toBe(true);
    expect(listResult(rows(5)).hasMore).toBe(false);
  });

  it('caps rows at maxRows and says so', () => {
    const result = listResult(rows(30), { total: 30 });
    expect(result).toMatchObject({ returned: 25, hasMore: true, truncated: 'maxRows' });
    expect(listResult(rows(30), { total: 30, maxRows: 5 }).returned).toBe(5);
  });

  it('redacts sensitive fields in rows', () => {
    const result = listResult([{ id: 1, password_hash: 'x', name: 'A' }], { total: 1 });
    expect(result.data).toEqual([{ id: 1, name: 'A' }]);
  });

  it('drops trailing rows to stay under maxBytes, 16 KB by default', () => {
    expect(DEFAULT_MAX_BYTES).toBe(16384);
    const big = rows(25, { notes: 'x'.repeat(1000) });
    const result = listResult(big, { total: 100 });
    expect(byteLength(result as unknown as JsonValue)).toBeLessThanOrEqual(16384);
    expect(result.returned).toBeLessThan(25);
    expect(result.returned).toBeGreaterThan(10);
    expect(result).toMatchObject({ hasMore: true, truncated: 'maxBytes' });
    expect(result.data[0]).toEqual(big[0]);
  });

  it('honors a custom maxBytes exactly', () => {
    for (const maxBytes of [200, 333, 1000, 4096]) {
      const result = listResult(rows(25, { name: 'Lorem ipsum dolor' }), { total: 25, maxBytes });
      expect(byteLength(result as unknown as JsonValue)).toBeLessThanOrEqual(maxBytes);
    }
  });

  it('shortens a single oversized first row instead of returning nothing', () => {
    const result = listResult([{ id: 1, body: 'y'.repeat(50_000) }], { total: 1, maxBytes: 2000 });
    expect(result.returned).toBe(1);
    expect(result.truncated).toBe('maxBytes');
    expect(byteLength(result as unknown as JsonValue)).toBeLessThanOrEqual(2000);
    expect((result.data[0] as { body: string }).body.endsWith('…')).toBe(true);
  });

  it('counts bytes, not characters', () => {
    const result = listResult(rows(25, { name: 'é'.repeat(100) }), { total: 25, maxBytes: 2000 });
    expect(byteLength(result as unknown as JsonValue)).toBeLessThanOrEqual(2000);
  });
});

describe('itemResult', () => {
  it('returns the redacted record', () => {
    expect(itemResult({ id: 1, cvv: '1', name: 'A' })).toEqual({ data: { id: 1, name: 'A' } });
  });

  it('shortens long values to fit maxBytes and marks the result', () => {
    const result = itemResult(
      { id: 1, description: 'z'.repeat(40_000), tags: Array.from({ length: 500 }, (_, i) => i) },
      { maxBytes: 4000 },
    );
    expect(result.truncated).toBe(true);
    expect(byteLength(result as unknown as JsonValue)).toBeLessThanOrEqual(4000);
  });

  it('throws result_too_large when nothing fits', () => {
    const wide = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`field_${i}`, i]));
    expect(() => itemResult(wide, { maxBytes: 500 })).toThrow(ToolError);
    try {
      itemResult(wide, { maxBytes: 500 });
    } catch (error) {
      expect((error as ToolError).code).toBe('result_too_large');
    }
  });
});
