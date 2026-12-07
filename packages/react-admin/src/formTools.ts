import {
  byteLength,
  toJsonValue,
  toolAnnotations,
  ToolError,
  type JsonObject,
  type JsonSchema,
  type SensitiveFieldsOption,
  type ToolDefinition,
} from '@ra-webmcp/core';
import type { RaRecord } from 'ra-core';

import type { ResolvedResourceConfig } from './config.js';
import { formFieldSchema, isEmptyValue, type FormField } from './formFields.js';
import type { CanAccess, PreparedTool } from './resourceTools.js';
import { untrustedNote } from './shared.js';

/** The parts of react-hook-form's form methods that `form_fill` uses. */
export interface FormView {
  setValue: (
    name: string,
    value: unknown,
    options: { shouldDirty: boolean; shouldTouch: boolean },
  ) => void;
  getValues: (name: string) => unknown;
  trigger: (names: string[]) => Promise<boolean>;
  getFieldState: (name: string) => { error?: { message?: unknown; type?: unknown } | undefined };
}

export interface FormToolDeps {
  getForm: () => FormView;
  /** The record being edited, for record-level permission checks. */
  getRecord: () => RaRecord | undefined;
  canAccess: CanAccess;
  translate: (message: string, options?: Record<string, unknown>) => string;
  /** Whether the user can see the input (not on an inactive tab or in a collapsed section). */
  isVisible: (name: string) => boolean;
}

export interface FormToolOptions {
  resource: ResolvedResourceConfig;
  /** Singular label, such as "Customer". */
  label: string;
  mode: 'create' | 'edit';
  fields: readonly FormField[];
  maxBytes: number;
  sensitiveFields: SensitiveFieldsOption;
}

const NOT_SAVED = 'Nothing was saved: the user reviews the form and clicks Save.';

/**
 * `form_fill`: fills inputs of the form on screen. It never saves; the user
 * reviews the form and clicks Save. Returns the fields filled, those the user
 * can't see, validation errors for them, required fields still empty, and the
 * form's values.
 */
export function prepareFormTools(options: FormToolOptions, deps: FormToolDeps): PreparedTool[] {
  return [fillTool(options, deps)];
}

interface FillInput {
  values: Record<string, unknown>;
}

function fillTool(options: FormToolOptions, deps: FormToolDeps): PreparedTool {
  const { resource, mode, fields } = options;
  const properties: Record<string, JsonSchema> = {};
  for (const field of fields) properties[field.name] = formFieldSchema(field);
  const fieldList = fields
    .map(
      (field) =>
        `${field.name}${field.label ? ` (${field.label}${field.required ? ', required' : ''})` : field.required ? ' (required)' : ''}`,
    )
    .join(', ');
  const about = resource.description ? ` (${resource.description})` : '';
  const what =
    mode === 'edit'
      ? `the ${options.label} edit form on screen`
      : `the new ${options.label} form on screen`;

  const tool: ToolDefinition<FillInput> = {
    name: 'form_fill',
    title: `Fill ${mode === 'edit' ? 'the' : 'a new'} ${options.label}`,
    description:
      `Fill inputs of ${what}${about}; the user sees the values appear. ` +
      `It never saves: the user reviews the form and clicks Save, so tell them to. ` +
      `Inputs not given keep their values. Call it with empty values to read the form. ` +
      (fieldList ? `Inputs: ${fieldList}. ` : 'This form has no inputs the agent may fill. ') +
      `Returns the inputs filled, validation errors for them, required inputs still empty, and the form's values. ` +
      `notVisible lists filled inputs the user can't see (another tab, a collapsed section): tell the user to check them before saving.` +
      untrustedNote(resource.untrustedContent),
    inputSchema: {
      type: 'object',
      properties: {
        values: {
          type: 'object',
          properties,
          additionalProperties: false,
          description: 'Values to put in the form, by input name',
        },
      },
      required: ['values'],
      additionalProperties: false,
    },
    annotations: toolAnnotations({ kind: 'fill', untrustedContent: resource.untrustedContent }),
    execute: async (input) => {
      const form = deps.getForm();
      const names = Object.keys(input.values);
      for (const name of names) {
        form.setValue(name, input.values[name], { shouldDirty: true, shouldTouch: true });
      }
      if (names.length > 0) await form.trigger(names);

      const errors: Record<string, string> = {};
      for (const name of names) {
        const message = errorText(form.getFieldState(name).error, deps.translate);
        if (message) errors[name] = message;
      }
      const values: Record<string, unknown> = {};
      for (const field of fields) values[field.name] = form.getValues(field.name);
      const missingRequired = fields
        .filter((field) => field.required && isEmptyValue(values[field.name]))
        .map((field) => field.name);

      const notVisible = names.filter((name) => !deps.isVisible(name));
      const head: JsonObject = {
        filled: names,
        ...(notVisible.length > 0 ? { notVisible } : {}),
        ...(Object.keys(errors).length > 0 ? { errors } : {}),
        missingRequired,
        saved: false,
        note: NOT_SAVED,
      };
      const result: JsonObject = { ...head, values: toJsonValue(values, options.sensitiveFields) };
      if (byteLength(result) <= options.maxBytes) return result;
      // Too large to return the values (long texts): report the rest.
      const withoutValues: JsonObject = { ...head, truncated: 'maxBytes' };
      if (byteLength(withoutValues) <= options.maxBytes) return withoutValues;
      throw new ToolError('result_too_large', 'The form state is too large to return.');
    },
  };
  return {
    tool,
    checkAccess: ({ signal }) => {
      const record = mode === 'edit' ? deps.getRecord() : undefined;
      return deps.canAccess({
        action: mode,
        resource: resource.name,
        ...(record ? { record } : {}),
        signal,
      });
    },
  };
}

const RA_ERROR_PREFIX = '@@react-admin@@';

/**
 * A field error as the user sees it. react-admin encodes input-level errors
 * as `@@react-admin@@` + JSON, and form-level errors as `{ message, args }`;
 * both carry translation keys (see react-admin's `ValidationError`).
 */
export function errorText(
  error: { message?: unknown; type?: unknown } | undefined,
  translate: FormToolDeps['translate'],
): string | undefined {
  if (!error) return undefined;
  let message: unknown = error.message;
  if (typeof message === 'string' && message.startsWith(RA_ERROR_PREFIX)) {
    const encoded = message.slice(RA_ERROR_PREFIX.length);
    try {
      message = JSON.parse(encoded) as unknown;
    } catch {
      message = encoded;
    }
  }
  if (message && typeof message === 'object' && 'message' in message) {
    const { message: key, args } = message as { message: unknown; args?: Record<string, unknown> };
    if (typeof key === 'string') return translate(key, { _: key, ...args });
  }
  if (typeof message === 'string' && message !== '') return translate(message, { _: message });
  return typeof error.type === 'string' ? `invalid (${error.type})` : 'invalid';
}
