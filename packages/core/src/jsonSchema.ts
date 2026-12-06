/**
 * The subset of JSON Schema that ra-webmcp generates for tool inputs and
 * outputs, and that `validateInput` checks. Other keywords may appear in a
 * schema (they are passed to the agent unchanged) but are not validated.
 */
export type JsonSchemaType =
  'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';

export interface JsonSchema {
  type?: JsonSchemaType | JsonSchemaType[];
  title?: string;
  description?: string;
  enum?: readonly unknown[];
  const?: unknown;
  default?: unknown;
  format?: string;
  // object
  properties?: Record<string, JsonSchema>;
  required?: readonly string[];
  additionalProperties?: boolean | JsonSchema;
  // array
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
  // string
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  // number
  minimum?: number;
  maximum?: number;
  // composition
  anyOf?: JsonSchema[];
}

/** One validation failure. `path` is a JSON-pointer-like path such as `/filter/status`. */
export interface ValidationIssue {
  path: string;
  message: string;
}

/**
 * Validates `value` against `schema` and returns the issues found (an empty
 * array when the value is valid). Supports the keywords listed on `JsonSchema`.
 *
 * Browsers and the polyfill don't validate tool input against `inputSchema`,
 * so every tool must validate its own input.
 */
export function validateInput(schema: JsonSchema, value: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  validateNode(schema, value, '', issues);
  return issues;
}

/** Formats issues as one line each, for an error message the agent can act on. */
export function formatIssues(issues: readonly ValidationIssue[]): string {
  return issues.map((issue) => `${issue.path || '(input)'}: ${issue.message}`).join('; ');
}

function validateNode(
  schema: JsonSchema,
  value: unknown,
  path: string,
  issues: ValidationIssue[],
): void {
  if (schema.anyOf) {
    const matches = schema.anyOf.some((option) => validateInput(option, value).length === 0);
    if (!matches) {
      issues.push({ path, message: 'does not match any allowed shape' });
      return;
    }
  }

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => hasType(value, type))) {
      issues.push({ path, message: `must be ${types.join(' or ')}` });
      return;
    }
  }

  if (schema.const !== undefined && !jsonEqual(schema.const, value)) {
    issues.push({ path, message: `must be ${JSON.stringify(schema.const)}` });
  }

  if (schema.enum && !schema.enum.some((option) => jsonEqual(option, value))) {
    issues.push({
      path,
      message: `must be one of ${schema.enum.map((option) => JSON.stringify(option)).join(', ')}`,
    });
  }

  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      issues.push({ path, message: `must have at least ${schema.minLength} characters` });
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      issues.push({ path, message: `must have at most ${schema.maxLength} characters` });
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) {
      issues.push({ path, message: `must match ${schema.pattern}` });
    }
  }

  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      issues.push({ path, message: `must be at least ${schema.minimum}` });
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      issues.push({ path, message: `must be at most ${schema.maximum}` });
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      issues.push({ path, message: `must have at least ${schema.minItems} items` });
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      issues.push({ path, message: `must have at most ${schema.maxItems} items` });
    }
    if (schema.items) {
      const itemSchema = schema.items;
      value.forEach((item, index) => validateNode(itemSchema, item, `${path}/${index}`, issues));
    }
  }

  if (isPlainObject(value)) {
    const properties = schema.properties ?? {};
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key) || value[key] === undefined) {
        issues.push({ path: `${path}/${key}`, message: 'is required' });
      }
    }
    for (const [key, propertyValue] of Object.entries(value)) {
      const propertySchema = properties[key];
      if (propertySchema) {
        if (propertyValue !== undefined) {
          validateNode(propertySchema, propertyValue, `${path}/${key}`, issues);
        }
      } else if (schema.additionalProperties === false) {
        issues.push({ path: `${path}/${key}`, message: 'is not an allowed property' });
      } else if (typeof schema.additionalProperties === 'object') {
        validateNode(schema.additionalProperties, propertyValue, `${path}/${key}`, issues);
      }
    }
  }
}

function hasType(value: unknown, type: JsonSchemaType): boolean {
  switch (type) {
    case 'object':
      return isPlainObject(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}
