import type { JsonSchema } from '@ra-webmcp/core';
import { inferTypeFromValues } from 'ra-core';

/** A field's meaning, as inferred from sample records. */
export type FieldKind =
  | 'id'
  | 'reference'
  | 'referenceArray'
  | 'string'
  | 'richText'
  | 'email'
  | 'url'
  | 'image'
  | 'number'
  | 'boolean'
  | 'date'
  | 'array'
  | 'object';

/** The JavaScript type of the field's values in the sample. */
export type ValueType = 'string' | 'number' | 'boolean' | 'mixed' | 'unknown';

export interface FieldInfo {
  name: string;
  kind: FieldKind;
  valueType: ValueType;
  /** For references: the referenced resource, as react-admin's inference guesses it. */
  reference?: string;
  /** A few distinct short values seen in the sample, when the field looks like a status or category. */
  examples?: string[];
}

const SCALAR_KINDS: ReadonlySet<FieldKind> = new Set([
  'id',
  'reference',
  'string',
  'email',
  'url',
  'number',
  'boolean',
  'date',
]);

const RANGE_KINDS: ReadonlySet<FieldKind> = new Set(['number', 'date']);

/** Examples are only kept when they look like codes, not free text (and can't carry instructions). */
const EXAMPLE_PATTERN = /^[A-Za-z0-9 _-]{1,24}$/;
const MAX_EXAMPLES = 8;

/**
 * Infers field names and kinds from sample records, using react-admin's own
 * `inferTypeFromValues`. Fields for which `isSensitive` returns true are left
 * out entirely, so they can't be returned, filtered or sorted on.
 */
export function inferFields(
  records: readonly Record<string, unknown>[],
  isSensitive: (fieldName: string) => boolean,
): FieldInfo[] {
  const values = new Map<string, unknown[]>();
  for (const record of records) {
    for (const [name, value] of Object.entries(record)) {
      if (isSensitive(name)) continue;
      let list = values.get(name);
      if (!list) {
        list = [];
        values.set(name, list);
      }
      if (value != null) list.push(value);
    }
  }

  const fields: FieldInfo[] = [];
  for (const [name, fieldValues] of values) {
    const field: FieldInfo = {
      name,
      kind: inferKind(name, fieldValues),
      valueType: valueTypeOf(fieldValues),
    };
    if (field.kind === 'reference' || field.kind === 'referenceArray') {
      const inferred = inferTypeFromValues(name, fieldValues) as {
        props?: { reference?: unknown };
      };
      if (typeof inferred.props?.reference === 'string') field.reference = inferred.props.reference;
    }
    const examples =
      field.kind === 'string' ? exampleValues(fieldValues, records.length) : undefined;
    if (examples) field.examples = examples;
    fields.push(field);
  }
  // id first, then the order fields appear in records.
  return fields.sort((a, b) => (a.name === 'id' ? -1 : b.name === 'id' ? 1 : 0));
}

function inferKind(name: string, values: unknown[]): FieldKind {
  if (values.length > 0 && values.every(Array.isArray)) {
    return /(_ids|Ids)$/.test(name) ? 'referenceArray' : 'array';
  }
  if (values.length > 0 && values.every(isObjectValue)) return 'object';
  const inferred = inferTypeFromValues(name, values) as { type: string };
  switch (inferred.type) {
    case 'id':
    case 'reference':
    case 'referenceArray':
    case 'richText':
    case 'email':
    case 'url':
    case 'image':
    case 'number':
    case 'boolean':
    case 'date':
    case 'array':
    case 'object':
      return inferred.type;
    default:
      return 'string';
  }
}

function isObjectValue(value: unknown): boolean {
  return (
    typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date)
  );
}

function valueTypeOf(values: unknown[]): ValueType {
  const types = new Set(values.map((value) => (value instanceof Date ? 'string' : typeof value)));
  if (types.size === 0) return 'unknown';
  if (types.size > 1) return 'mixed';
  const [only] = types;
  return only === 'string' || only === 'number' || only === 'boolean' ? only : 'mixed';
}

function exampleValues(values: unknown[], sampleSize: number): string[] | undefined {
  if (sampleSize < 5 || values.length === 0) return undefined;
  const distinct = [...new Set(values)];
  if (distinct.length > MAX_EXAMPLES || distinct.length === values.length) return undefined;
  if (!distinct.every((value) => typeof value === 'string' && EXAMPLE_PATTERN.test(value))) {
    return undefined;
  }
  return (distinct as string[]).sort();
}

/** Fields that can be filtered and sorted on: scalars only. */
export function isScalarField(field: FieldInfo): boolean {
  return SCALAR_KINDS.has(field.kind);
}

/** JSON Schema for one filter value of this field. */
export function filterValueSchema(field: FieldInfo): JsonSchema {
  if (field.kind === 'id' || field.kind === 'reference') return { type: ['string', 'integer'] };
  switch (field.valueType) {
    case 'number':
      return { type: 'number' };
    case 'boolean':
      return { type: 'boolean' };
    case 'string':
      return { type: 'string' };
    default:
      return { type: ['string', 'number', 'boolean'] };
  }
}

/** Describes a field for an LLM: `total (number)`, `customer_id (reference to customers)`. */
export function describeField(field: FieldInfo): string {
  let kind: string = field.kind;
  if (field.kind === 'reference' && field.reference) kind = `reference to ${field.reference}`;
  if (field.kind === 'referenceArray' && field.reference) kind = `references to ${field.reference}`;
  if (field.kind === 'richText') kind = 'HTML text';
  if (field.examples) kind += `, e.g. ${field.examples.join(', ')}`;
  return `${field.name} (${kind})`;
}

/**
 * The `filter` property of a search tool's input: exact-match filters for
 * scalar fields, plus `_gte` and `_lte` range filters for numbers and dates
 * (the convention of react-admin's fake REST and JSON server data providers).
 * `extra` adds or replaces filter keys.
 */
export function buildFilterSchema(
  fields: readonly FieldInfo[],
  extra: Record<string, JsonSchema> = {},
): JsonSchema {
  const properties: Record<string, JsonSchema> = {};
  for (const field of fields) {
    if (!isScalarField(field)) continue;
    const value = filterValueSchema(field);
    properties[field.name] = { ...value, description: `Exact ${field.name}` };
    if (RANGE_KINDS.has(field.kind)) {
      const rangeValue: JsonSchema = field.kind === 'date' ? { type: 'string' } : value;
      properties[`${field.name}_gte`] = { ...rangeValue, description: `${field.name} at least` };
      properties[`${field.name}_lte`] = { ...rangeValue, description: `${field.name} at most` };
    }
  }
  return { type: 'object', properties: { ...properties, ...extra }, additionalProperties: false };
}
