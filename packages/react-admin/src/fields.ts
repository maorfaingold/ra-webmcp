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

/**
 * Field names, example values and choices end up in tool descriptions and
 * schemas, which agents read as trusted. Only identifier-like field names,
 * one-word examples and short choice lists are used, so record text can't
 * carry instructions there.
 */
const FIELD_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
/** Examples are only kept when they look like codes: one word, seen in two records or more. */
const EXAMPLE_PATTERN = /^[A-Za-z0-9_-]{1,24}$/;
const MAX_EXAMPLES = 8;
const MAX_CHOICES = 50;
const MAX_CHOICE_LENGTH = 64;

/**
 * The values to offer as an enum, or undefined when there are too many or one
 * is too long to be a code (a list built from record text, for example).
 */
export function describableChoices<T extends string | number | boolean>(
  values: readonly T[],
): T[] | undefined {
  if (values.length === 0 || values.length > MAX_CHOICES) return undefined;
  if (values.some((value) => typeof value === 'string' && value.length > MAX_CHOICE_LENGTH)) {
    return undefined;
  }
  return [...values];
}

/**
 * Infers field names and kinds from sample records, using react-admin's own
 * `inferTypeFromValues`. Fields for which `isSensitive` returns true are left
 * out entirely, so they can't be returned, filtered or sorted on. Fields whose
 * names aren't identifiers are left out too: they aren't described, filtered
 * or sorted on, though results still contain them.
 */
export function inferFields(
  records: readonly Record<string, unknown>[],
  isSensitive: (fieldName: string) => boolean,
): FieldInfo[] {
  const values = new Map<string, unknown[]>();
  for (const record of records) {
    for (const [name, value] of Object.entries(record)) {
      if (isSensitive(name) || !FIELD_NAME_PATTERN.test(name)) continue;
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
  const counts = new Map<unknown, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  if (counts.size > MAX_EXAMPLES) return undefined;
  if (
    ![...counts.keys()].every((value) => typeof value === 'string' && EXAMPLE_PATTERN.test(value))
  ) {
    return undefined;
  }
  const repeated = [...counts].filter(([, count]) => count >= 2).map(([value]) => value as string);
  return repeated.length > 0 ? repeated.sort() : undefined;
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
