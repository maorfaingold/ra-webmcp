import type { JsonSchema } from '@ra-webmcp/core';

import { describableChoices } from './fields.js';

/** One input of the form on screen that an agent may fill. */
export interface FormField {
  /** The react-hook-form name, which is the input's `source`. */
  name: string;
  /** The label shown on screen, without the required marker. */
  label?: string;
  required: boolean;
  kind: 'string' | 'email' | 'url' | 'number' | 'boolean' | 'date' | 'datetime' | 'array';
  /** For arrays: the type of the items. */
  itemType?: 'string' | 'number';
  /** Values offered on screen (radio buttons). */
  choices?: string[];
}

/** What field discovery needs from the form: kept small so tests can fake it. */
export interface FormSource {
  /** Names of the mounted inputs (react-hook-form's `control._names`). */
  mounted: Iterable<string>;
  disabled: Iterable<string>;
  arrays: Iterable<string>;
  getValue: (name: string) => unknown;
  /** The form's DOM element, for labels, input types and choices. */
  root: Element | null;
}

/**
 * Lists the inputs an agent may fill: mounted, enabled, scalar or
 * array-of-scalar inputs that `isAllowed` accepts. Array inputs of objects
 * (`ArrayInput`) and their rows are left out.
 *
 * react-admin doesn't publish input metadata, so each input's label,
 * required marker and type are read from the DOM (`<label>`, the `*` that
 * react-admin adds to required labels, the `type` attribute), then from its
 * current value.
 */
export function discoverFormFields(
  source: FormSource,
  isAllowed: (name: string) => boolean,
): FormField[] {
  const disabled = new Set(source.disabled);
  const arrays = new Set(source.arrays);
  const fields: FormField[] = [];
  for (const name of new Set(source.mounted)) {
    if (disabled.has(name) || arrays.has(name)) continue;
    if (/(^|\.)\d+(\.|$)/.test(name)) continue; // a row of an array input
    if (!isAllowed(name)) continue;
    const element = findInput(source.root, name);
    if (isReadOnly(element)) continue;
    const field = describeInput(name, element, source.getValue(name), source.root);
    if (field) fields.push(field);
  }
  return fields;
}

function attributeSelector(attribute: string, value: string): string {
  return `[${attribute}="${value.replace(/["\\]/g, '\\$&')}"]`;
}

function findInput(root: Element | null, name: string): HTMLElement | null {
  if (!root) return null;
  return (
    root.querySelector<HTMLElement>(attributeSelector('name', name)) ??
    root.querySelector<HTMLElement>(attributeSelector('id', name))
  );
}

/**
 * Whether the user can see the input: not under `display: none` (how
 * react-admin hides an inactive tab), `visibility: hidden` or a `hidden`
 * element. Uses the browser's `checkVisibility` when it has one. An input that
 * can't be found, or a `type="hidden"` input standing in for a custom one,
 * counts as visible: this flags what's known to be off screen, nothing more.
 */
export function isInputVisible(root: Element | null, name: string): boolean {
  const element = findInput(root, name);
  if (!element || element.getAttribute('type') === 'hidden') return true;
  const withCheck = element as HTMLElement & {
    checkVisibility?: (options?: { visibilityProperty?: boolean }) => boolean;
  };
  if (typeof withCheck.checkVisibility === 'function') {
    return withCheck.checkVisibility({ visibilityProperty: true });
  }
  const view = element.ownerDocument.defaultView;
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (node.hasAttribute('hidden')) return false;
    const style = view?.getComputedStyle(node);
    if (style?.display === 'none' || style?.visibility === 'hidden') return false;
  }
  return true;
}

function isReadOnly(element: HTMLElement | null): boolean {
  if (!element) return false;
  const input = element as HTMLInputElement;
  return input.disabled === true || input.readOnly === true;
}

const REQUIRED_MARK = /[\s\u2009]*\*\s*$/;

function labelText(element: HTMLElement | null, root: Element | null): string | undefined {
  if (!element) return undefined;
  const labels = (element as HTMLInputElement).labels;
  let text: string | null | undefined =
    labels && labels.length > 0 ? labels[0]?.textContent : undefined;
  if (!text) {
    const labelledBy = element.getAttribute('aria-labelledby');
    const id = labelledBy?.split(/\s+/)[0];
    if (id && root) text = root.ownerDocument.getElementById(id)?.textContent;
  }
  if (!text) {
    // Inputs without a <label for> (MUI selects): the label of the closest form control.
    text = element
      .closest('.MuiFormControl-root, fieldset')
      ?.querySelector('label, legend')?.textContent;
  }
  const trimmed = text?.replace(/\s+/g, ' ').trim();
  return trimmed ? trimmed : undefined;
}

function describeInput(
  name: string,
  element: HTMLElement | null,
  value: unknown,
  root: Element | null,
): FormField | undefined {
  const rawLabel = labelText(element, root);
  const required =
    (rawLabel !== undefined && REQUIRED_MARK.test(rawLabel)) ||
    (element as HTMLInputElement | null)?.required === true ||
    element?.getAttribute('aria-required') === 'true';
  const label = rawLabel?.replace(REQUIRED_MARK, '') || undefined;
  const inputType = element?.getAttribute('type')?.toLowerCase();

  const field: FormField = { name, required, kind: 'string', ...(label ? { label } : {}) };
  const radios = root
    ? [
        ...root.querySelectorAll<HTMLInputElement>(
          `input[type="radio"]${attributeSelector('name', name)}`,
        ),
      ]
        .map((radio) => radio.value)
        .filter((choice) => choice !== '')
    : [];
  const choices = describableChoices([...new Set(radios)]);
  if (choices) {
    field.choices = choices;
    return field;
  }

  if (inputType === 'checkbox' || typeof value === 'boolean') field.kind = 'boolean';
  else if (inputType === 'number' || typeof value === 'number') field.kind = 'number';
  else if (inputType === 'date') field.kind = 'date';
  else if (inputType === 'datetime-local') field.kind = 'datetime';
  else if (inputType === 'email') field.kind = 'email';
  else if (inputType === 'url') field.kind = 'url';
  else if (Array.isArray(value)) {
    if (!value.every((item) => typeof item === 'string' || typeof item === 'number'))
      return undefined;
    field.kind = 'array';
    field.itemType =
      value.length > 0 && value.every((item) => typeof item === 'number') ? 'number' : 'string';
  } else if (value instanceof Date) field.kind = 'date';
  else if (value !== null && typeof value === 'object') return undefined; // nested object input
  return field;
}

/** The JSON Schema of one field's value in `form_fill`'s input. */
export function formFieldSchema(field: FormField): JsonSchema {
  const description = [field.label, field.required ? 'required' : undefined]
    .filter(Boolean)
    .join(', ');
  const withDescription = (schema: JsonSchema): JsonSchema =>
    description ? { ...schema, description } : schema;
  if (field.choices) return withDescription({ enum: field.choices });
  switch (field.kind) {
    case 'boolean':
      return withDescription({ type: 'boolean' });
    case 'number':
      return withDescription({ type: 'number' });
    case 'date':
      return {
        type: 'string',
        pattern: '^\\d{4}-\\d{2}-\\d{2}$',
        description: [description, 'date as YYYY-MM-DD'].filter(Boolean).join(', '),
      };
    case 'datetime':
      return {
        type: 'string',
        description: [description, 'date and time as YYYY-MM-DDTHH:mm'].filter(Boolean).join(', '),
      };
    case 'email':
      return withDescription({ type: 'string', format: 'email' });
    case 'url':
      return withDescription({ type: 'string', format: 'uri' });
    case 'array':
      return withDescription({ type: 'array', items: { type: field.itemType ?? 'string' } });
    default:
      return withDescription({ type: 'string' });
  }
}

/** Whether a value counts as empty for a required field. */
export function isEmptyValue(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  );
}
