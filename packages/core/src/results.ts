import { ToolError } from './errors.js';
import { isPlainObject } from './jsonSchema.js';
import { createSensitiveFieldMatcher, type SensitiveFieldPattern } from './sensitive.js';

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/** At most this many rows per list result, unless configured otherwise. */
export const DEFAULT_MAX_ROWS = 25;
/** At most this many bytes of serialized JSON per result, unless configured otherwise. */
export const DEFAULT_MAX_BYTES = 16 * 1024;

/** A field-name predicate, or patterns to build one from (see `createSensitiveFieldMatcher`). */
export type SensitiveFieldsOption =
  readonly SensitiveFieldPattern[] | ((fieldName: string) => boolean);

export interface ResultLimits {
  /** Maximum rows in a list result. Default 25. */
  maxRows?: number;
  /** Maximum size of the serialized result, in UTF-8 bytes. Default 16 KB. */
  maxBytes?: number;
  /** Fields never returned, at any depth. Defaults to `DEFAULT_SENSITIVE_FIELDS`. */
  sensitiveFields?: SensitiveFieldsOption;
}

const defaultMatcher = createSensitiveFieldMatcher();

function resolveMatcher(option: SensitiveFieldsOption | undefined): (fieldName: string) => boolean {
  if (option === undefined) return defaultMatcher;
  return typeof option === 'function' ? option : createSensitiveFieldMatcher(option);
}

/**
 * Converts any value into plain JSON and removes sensitive fields at every
 * depth. Dates become ISO strings and bigints become strings. `undefined`,
 * functions, symbols and circular references are dropped.
 */
export function toJsonValue(value: unknown, sensitiveFields?: SensitiveFieldsOption): JsonValue {
  return convert(value, resolveMatcher(sensitiveFields), new WeakSet()) ?? null;
}

/** Alias of `toJsonValue`, for call sites where redaction is the point. */
export const redactSensitive = toJsonValue;

function convert(
  value: unknown,
  isSensitive: (fieldName: string) => boolean,
  seen: WeakSet<object>,
): JsonValue | undefined {
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value;
    case 'number':
      return Number.isFinite(value) ? value : null;
    case 'bigint':
      return value.toString();
    case 'undefined':
    case 'function':
    case 'symbol':
      return undefined;
  }
  if (value === null) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const object = value as object;
  if (seen.has(object)) return undefined;
  seen.add(object);
  try {
    if (Array.isArray(object)) {
      return object.map((item) => convert(item, isSensitive, seen) ?? null);
    }
    if (!isPlainObject(object) && typeof (object as { toJSON?: unknown }).toJSON === 'function') {
      return convert((object as { toJSON: () => unknown }).toJSON(), isSensitive, seen);
    }
    const result: JsonObject = {};
    for (const [key, child] of Object.entries(object)) {
      if (isSensitive(key)) continue;
      const converted = convert(child, isSensitive, seen);
      if (converted !== undefined) result[key] = converted;
    }
    return result;
  } finally {
    seen.delete(object);
  }
}

/** Serializes a value as compact JSON (no whitespace), through `toJsonValue`. */
export function compactJson(value: unknown, sensitiveFields?: SensitiveFieldsOption): string {
  return JSON.stringify(toJsonValue(value, sensitiveFields));
}

const encoder = new TextEncoder();

/** Size of the value's JSON serialization, in UTF-8 bytes. */
export function byteLength(value: JsonValue): number {
  return encoder.encode(JSON.stringify(value)).length;
}

/** Keeps the first `maxRows` rows. */
export function capRows<T>(
  rows: readonly T[],
  maxRows: number = DEFAULT_MAX_ROWS,
): { rows: T[]; truncated: boolean } {
  const limit = Math.max(0, Math.floor(maxRows));
  return { rows: rows.slice(0, limit), truncated: rows.length > limit };
}

/** A list result, as returned by search tools. */
export interface ListResult {
  /** Total number of matching records, when the data source knows it. */
  total?: number;
  /** Number of rows in `data`. */
  returned: number;
  /** Whether more matching records exist than were returned. */
  hasMore: boolean;
  /** Why fewer rows than available were returned, if a cap applied. */
  truncated?: 'maxRows' | 'maxBytes';
  data: JsonValue[];
}

export interface ListResultOptions extends ResultLimits {
  /** Total matching records, from the data source. */
  total?: number;
  /** Index of the first record in the full result set. Default 0. */
  offset?: number;
  /** Whether the data source has more records, when it doesn't know `total`. */
  hasNextPage?: boolean;
}

/**
 * Builds a list result: removes sensitive fields, keeps at most `maxRows`
 * rows, then drops rows from the end until the serialized result fits in
 * `maxBytes`. A first row that's too large on its own is shortened (long
 * strings and arrays are cut), so the result always fits.
 */
export function listResult(
  records: readonly unknown[],
  options: ListResultOptions = {},
): ListResult {
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const offset = options.offset ?? 0;
  const isSensitive = resolveMatcher(options.sensitiveFields);

  const capped = capRows(records, maxRows);
  let truncated: ListResult['truncated'] = capped.truncated ? 'maxRows' : undefined;
  const rows = capped.rows.map((record) => toJsonValue(record, isSensitive));

  const build = (data: JsonValue[]): ListResult => {
    const hasMore =
      truncated !== undefined ||
      (options.total !== undefined
        ? offset + data.length < options.total
        : options.hasNextPage === true);
    return {
      ...(options.total !== undefined ? { total: options.total } : {}),
      returned: data.length,
      hasMore,
      ...(truncated !== undefined ? { truncated } : {}),
      data,
    };
  };

  let result = build(rows);
  if (byteLength(result as unknown as JsonValue) <= maxBytes) return result;

  // Too large: keep as many leading rows as fit.
  truncated = 'maxBytes';
  const envelopeBytes = byteLength(build([]) as unknown as JsonValue);
  const kept: JsonValue[] = [];
  let used = envelopeBytes;
  for (const row of rows) {
    const rowBytes = byteLength(row) + (kept.length > 0 ? 1 : 0);
    if (used + rowBytes > maxBytes) break;
    kept.push(row);
    used += rowBytes;
  }
  if (kept.length === 0 && rows.length > 0) {
    const first = shrinkToFit(rows[0] as JsonValue, maxBytes - envelopeBytes);
    if (first !== undefined) kept.push(first);
  }
  result = build(kept);
  // The envelope's numbers can grow by a few digits; trim until it fits.
  while (byteLength(result as unknown as JsonValue) > maxBytes && kept.length > 0) {
    kept.pop();
    result = build(kept);
  }
  return result;
}

/** A single-record result, as returned by get tools. */
export interface ItemResult {
  data: JsonValue;
  /** Present when long strings or arrays were shortened to fit `maxBytes`. */
  truncated?: true;
}

/**
 * Builds a single-record result: removes sensitive fields, and shortens long
 * strings and arrays when the result would exceed `maxBytes`. Throws a
 * `ToolError('result_too_large')` when even the shortened record doesn't fit.
 */
export function itemResult(record: unknown, options: ResultLimits = {}): ItemResult {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const data = toJsonValue(record, options.sensitiveFields);
  if (byteLength({ data }) <= maxBytes) return { data };

  const overhead = byteLength({ data: null, truncated: true }) - byteLength(null);
  const shrunk = shrinkToFit(data, maxBytes - overhead);
  if (shrunk === undefined) {
    throw new ToolError(
      'result_too_large',
      `The record is larger than the ${maxBytes}-byte result limit, even with long values shortened.`,
    );
  }
  return { data: shrunk, truncated: true };
}

const SHRINK_STEPS: ReadonlyArray<{ maxString: number; maxArray: number }> = [
  { maxString: 2000, maxArray: 50 },
  { maxString: 500, maxArray: 20 },
  { maxString: 120, maxArray: 5 },
  { maxString: 40, maxArray: 2 },
];

function shrinkToFit(value: JsonValue, maxBytes: number): JsonValue | undefined {
  for (const step of SHRINK_STEPS) {
    const shrunk = shrink(value, step.maxString, step.maxArray);
    if (byteLength(shrunk) <= maxBytes) return shrunk;
  }
  return undefined;
}

function shrink(value: JsonValue, maxString: number, maxArray: number): JsonValue {
  if (typeof value === 'string') {
    return value.length > maxString ? `${value.slice(0, maxString)}…` : value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, maxArray).map((item) => shrink(item, maxString, maxArray));
  }
  if (value !== null && typeof value === 'object') {
    const result: JsonObject = {};
    for (const [key, child] of Object.entries(value)) {
      result[key] = shrink(child, maxString, maxArray);
    }
    return result;
  }
  return value;
}
