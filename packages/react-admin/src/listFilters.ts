import type { JsonSchema } from '@ra-webmcp/core';
import { isValidElement, type ReactNode } from 'react';

import { describableChoices, filterValueSchema, type FieldInfo } from './fields.js';

/** One filter key the agent may set on a list. */
export interface ListFilterKey {
  key: string;
  schema: JsonSchema;
  /** The list shows this filter's input at all times. */
  alwaysOn: boolean;
  /** Comes from one of the list's filter inputs (otherwise from the config's `filters`). */
  fromInput: boolean;
}

const OPERATOR_SUFFIX = /_(gte|lte|gt|lt|neq|eq|q)$/;

/** The field a filter key applies to: `total_gte` → `total`. */
export function baseFieldName(key: string): string {
  return key.replace(OPERATOR_SUFFIX, '');
}

interface FilterInputProps {
  source?: unknown;
  label?: unknown;
  choices?: unknown;
  optionValue?: unknown;
  reference?: unknown;
  alwaysOn?: unknown;
}

export interface DescribeFiltersOptions {
  /** Fields inferred from the list's records, used to type inputs the component can't tell. */
  fields: readonly FieldInfo[];
  /** Extra filter keys from the config, as JSON Schemas. They win over inputs with the same key. */
  extra?: Record<string, JsonSchema> | undefined;
  /** Whether the key may be exposed (not sensitive, allowed by the config's `fields`). */
  isAllowed: (key: string) => boolean;
}

/**
 * Describes the filter keys of a list from its filter inputs (the elements
 * passed to `<List filters>`), as JSON Schemas for a tool's input.
 *
 * Types come from the input's props first (`choices`, `reference`), then
 * from its component name (`NumberInput`, `DateInput`), then from the
 * records' inferred fields. Component names are only a hint: production
 * builds may minify them.
 */
export function describeFilterInputs(
  inputs: readonly ReactNode[] | undefined,
  options: DescribeFiltersOptions,
): ListFilterKey[] {
  const keys = new Map<string, ListFilterKey>();
  for (const input of inputs ?? []) {
    if (!isValidElement<FilterInputProps>(input)) continue;
    const props = input.props;
    if (typeof props.source !== 'string' || props.source === '') continue;
    const key = props.source;
    if (keys.has(key) || !options.isAllowed(key)) continue;
    keys.set(key, {
      key,
      schema: inputSchema(key, props, componentName(input.type), options.fields),
      alwaysOn: props.alwaysOn === true,
      fromInput: true,
    });
  }
  for (const [key, schema] of Object.entries(options.extra ?? {})) {
    if (!options.isAllowed(key)) continue;
    keys.set(key, {
      key,
      schema,
      alwaysOn: keys.get(key)?.alwaysOn ?? false,
      fromInput: keys.get(key)?.fromInput ?? false,
    });
  }
  return [...keys.values()];
}

function componentName(type: unknown): string {
  if (typeof type === 'string') return type;
  if (!type || (typeof type !== 'function' && typeof type !== 'object')) return '';
  const candidate = type as {
    displayName?: unknown;
    name?: unknown;
    render?: { name?: unknown };
    type?: unknown;
  };
  if (typeof candidate.displayName === 'string') return candidate.displayName;
  if (typeof candidate.name === 'string' && candidate.name !== '') return candidate.name;
  if (typeof candidate.render?.name === 'string') return candidate.render.name; // forwardRef
  if (candidate.type) return componentName(candidate.type); // memo
  return '';
}

function inputSchema(
  key: string,
  props: FilterInputProps,
  name: string,
  fields: readonly FieldInfo[],
): JsonSchema {
  const field =
    fields.find((candidate) => candidate.name === key) ??
    fields.find((candidate) => candidate.name === baseFieldName(key));
  const label = typeof props.label === 'string' && props.label !== '' ? props.label : undefined;
  const reference = typeof props.reference === 'string' ? props.reference : undefined;
  const choices = describableChoices(choiceValues(props.choices, props.optionValue));

  let value: JsonSchema;
  let note: string | undefined;
  if (choices) {
    value = { enum: choices };
  } else if (reference || field?.kind === 'reference') {
    value = { type: ['string', 'integer'] };
    const target = reference ?? field?.reference;
    note = target ? `id of a ${target} record` : 'record id';
  } else if (/Boolean/.test(name)) {
    value = { type: 'boolean' };
  } else if (/Number/.test(name)) {
    value = { type: 'number' };
  } else if (/Date|Time/.test(name) || field?.kind === 'date') {
    value = { type: 'string' };
    note = 'ISO 8601 date';
  } else if (field) {
    value = filterValueSchema(field);
  } else if (key === 'q' || /Search|Text/.test(name)) {
    value = { type: 'string' };
    if (key === 'q') note = 'full-text search';
  } else {
    value = { type: ['string', 'number', 'boolean'] };
  }

  const isArray = /Array|CheckboxGroup/.test(name);
  const description = [label, note].filter(Boolean).join(', ') || undefined;
  const schema: JsonSchema = isArray ? { type: 'array', items: value } : value;
  return description ? { ...schema, description } : schema;
}

function choiceValues(choices: unknown, optionValue: unknown): (string | number | boolean)[] {
  if (!Array.isArray(choices)) return [];
  const valueKey = typeof optionValue === 'string' ? optionValue : 'id';
  const values: (string | number | boolean)[] = [];
  for (const choice of choices) {
    const value: unknown =
      choice && typeof choice === 'object' ? (choice as Record<string, unknown>)[valueKey] : choice;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      if (!values.includes(value)) values.push(value);
    }
  }
  return values;
}
