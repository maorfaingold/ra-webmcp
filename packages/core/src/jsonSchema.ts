/**
 * The subset of JSON Schema that ra-webmcp generates for tool inputs and
 * outputs, and that `validateInput` checks. `assertSupportedSchema` refuses a
 * schema that uses any other validation keyword, so input is never passed as
 * valid because of a keyword the validator skipped.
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
  examples?: readonly unknown[];
  format?: string;
  // object
  properties?: Record<string, JsonSchema>;
  required?: readonly string[];
  additionalProperties?: boolean | JsonSchema;
  propertyNames?: JsonSchema;
  minProperties?: number;
  maxProperties?: number;
  // array
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  // string
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  // number
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  multipleOf?: number;
  // composition
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
  not?: JsonSchema;
  // references, resolved within the schema only
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
  definitions?: Record<string, JsonSchema>;
  // annotations
  $schema?: string;
  $id?: string;
  $comment?: string;
  deprecated?: boolean;
  readOnly?: boolean;
  writeOnly?: boolean;
}

/** One validation failure. `path` is a JSON-pointer-like path such as `/filter/status`. */
export interface ValidationIssue {
  path: string;
  message: string;
}

/** Keywords `validateInput` checks. */
const VALIDATION_KEYWORDS = new Set([
  'type',
  'enum',
  'const',
  'properties',
  'required',
  'additionalProperties',
  'propertyNames',
  'minProperties',
  'maxProperties',
  'items',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'anyOf',
  'oneOf',
  'allOf',
  'not',
  '$ref',
  '$defs',
  'definitions',
]);

/** Keywords that only describe, and constrain nothing. */
const ANNOTATION_KEYWORDS = new Set([
  '$schema',
  '$id',
  '$comment',
  'title',
  'description',
  'default',
  'examples',
  'format',
  'deprecated',
  'readOnly',
  'writeOnly',
]);

/** Deeper than this, a schema is treated as a reference loop. */
const MAX_DEPTH = 64;

/**
 * Validates `value` against `schema` and returns the issues found (an empty
 * array when the value is valid). Supports the keywords listed on `JsonSchema`;
 * `$ref` resolves to `#`, `#/$defs/…` or `#/definitions/…` of the same schema.
 *
 * Browsers and the polyfill don't validate tool input against `inputSchema`,
 * so every tool must validate its own input. Check the schema once with
 * `assertSupportedSchema` (`registerTool` does).
 */
export function validateInput(schema: JsonSchema, value: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  validateNode(schema, value, '', issues, schema, 0);
  return issues;
}

/** Formats issues as one line each, for an error message the agent can act on. */
export function formatIssues(issues: readonly ValidationIssue[]): string {
  return issues.map((issue) => `${issue.path || '(input)'}: ${issue.message}`).join('; ');
}

/**
 * Throws a `TypeError` when `schema` uses a keyword `validateInput` can't
 * check (such as `patternProperties`, `prefixItems` or `if`), a `$ref` it can't
 * resolve, or a `pattern` that isn't a valid regular expression. Annotations
 * (`title`, `description`, `format`, `examples`, `default`…) are allowed.
 */
export function assertSupportedSchema(schema: JsonSchema): void {
  const problems: string[] = [];
  checkSchema(schema, '', schema, problems);
  if (problems.length > 0) {
    throw new TypeError(
      `Unsupported JSON Schema keywords in inputSchema: ${problems.join(', ')}. ra-webmcp cannot validate input against them.`,
    );
  }
}

function checkSchema(schema: unknown, path: string, root: JsonSchema, problems: string[]): void {
  if (!isPlainObject(schema)) {
    problems.push(path || '/');
    return;
  }
  for (const [keyword, value] of Object.entries(schema)) {
    const at = `${path}/${keyword}`;
    if (ANNOTATION_KEYWORDS.has(keyword)) continue;
    if (!VALIDATION_KEYWORDS.has(keyword)) {
      problems.push(at);
      continue;
    }
    switch (keyword) {
      case 'properties':
      case '$defs':
      case 'definitions':
        if (!isPlainObject(value)) problems.push(at);
        else {
          for (const [name, child] of Object.entries(value)) {
            checkSchema(child, `${at}/${name}`, root, problems);
          }
        }
        break;
      case 'items':
      case 'propertyNames':
      case 'not':
        checkSchema(value, at, root, problems);
        break;
      case 'additionalProperties':
        if (typeof value !== 'boolean') checkSchema(value, at, root, problems);
        break;
      case 'anyOf':
      case 'oneOf':
      case 'allOf':
        if (!Array.isArray(value) || value.length === 0) problems.push(at);
        else value.forEach((child, index) => checkSchema(child, `${at}/${index}`, root, problems));
        break;
      case 'exclusiveMinimum':
      case 'exclusiveMaximum':
      case 'multipleOf':
        if (typeof value !== 'number' || (keyword === 'multipleOf' && value <= 0)) {
          problems.push(at);
        }
        break;
      case 'pattern':
        if (typeof value !== 'string' || !compiles(value)) problems.push(at);
        break;
      case '$ref':
        if (typeof value !== 'string' || resolveRef(root, value) === undefined) problems.push(at);
        break;
    }
  }
}

function compiles(pattern: string): boolean {
  try {
    new RegExp(pattern, 'u');
    return true;
  } catch {
    return false;
  }
}

/** Resolves `#`, `#/$defs/name` and `#/definitions/name` (JSON pointers) within `root`. */
function resolveRef(root: JsonSchema, ref: string): JsonSchema | undefined {
  if (ref === '#') return root;
  if (!ref.startsWith('#/')) return undefined;
  let node: unknown = root;
  for (const raw of ref.slice(2).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!isPlainObject(node) || !Object.hasOwn(node, key)) return undefined;
    node = node[key];
  }
  return isPlainObject(node) ? node : undefined;
}

function matches(schema: JsonSchema, value: unknown, root: JsonSchema, depth: number): boolean {
  const issues: ValidationIssue[] = [];
  validateNode(schema, value, '', issues, root, depth + 1);
  return issues.length === 0;
}

function validateNode(
  schema: JsonSchema,
  value: unknown,
  path: string,
  issues: ValidationIssue[],
  root: JsonSchema,
  depth: number,
): void {
  if (depth > MAX_DEPTH) {
    issues.push({ path, message: 'is nested too deeply to validate' });
    return;
  }

  if (schema.$ref !== undefined) {
    const target = resolveRef(root, schema.$ref);
    if (!target) {
      issues.push({ path, message: 'has a schema reference that cannot be resolved' });
      return;
    }
    validateNode(target, value, path, issues, root, depth + 1);
  }

  for (const option of schema.allOf ?? []) {
    validateNode(option, value, path, issues, root, depth + 1);
  }

  if (schema.anyOf) {
    if (!schema.anyOf.some((option) => matches(option, value, root, depth))) {
      issues.push({ path, message: 'does not match any allowed shape' });
      return;
    }
  }

  if (schema.oneOf) {
    const count = schema.oneOf.filter((option) => matches(option, value, root, depth)).length;
    if (count !== 1) {
      issues.push({
        path,
        message:
          count === 0 ? 'does not match any allowed shape' : 'matches more than one allowed shape',
      });
      return;
    }
  }

  if (schema.not && matches(schema.not, value, root, depth)) {
    issues.push({ path, message: 'matches a shape that is not allowed' });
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
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) {
      issues.push({ path, message: `must be greater than ${schema.exclusiveMinimum}` });
    }
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) {
      issues.push({ path, message: `must be less than ${schema.exclusiveMaximum}` });
    }
    if (schema.multipleOf !== undefined && !isMultipleOf(value, schema.multipleOf)) {
      issues.push({ path, message: `must be a multiple of ${schema.multipleOf}` });
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      issues.push({ path, message: `must have at least ${schema.minItems} items` });
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      issues.push({ path, message: `must have at most ${schema.maxItems} items` });
    }
    if (schema.uniqueItems === true) {
      const seen = new Set(value.map((item) => stableJson(item)));
      if (seen.size !== value.length) {
        issues.push({ path, message: 'must not contain duplicate items' });
      }
    }
    if (schema.items) {
      const itemSchema = schema.items;
      value.forEach((item, index) =>
        validateNode(itemSchema, item, `${path}/${index}`, issues, root, depth + 1),
      );
    }
  }

  if (isPlainObject(value)) {
    const properties = schema.properties ?? {};
    const keys = Object.keys(value).filter((key) => value[key] !== undefined);
    if (schema.minProperties !== undefined && keys.length < schema.minProperties) {
      issues.push({ path, message: `must have at least ${schema.minProperties} properties` });
    }
    if (schema.maxProperties !== undefined && keys.length > schema.maxProperties) {
      issues.push({ path, message: `must have at most ${schema.maxProperties} properties` });
    }
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key) || value[key] === undefined) {
        issues.push({ path: `${path}/${key}`, message: 'is required' });
      }
    }
    for (const [key, propertyValue] of Object.entries(value)) {
      if (schema.propertyNames && !matches(schema.propertyNames, key, root, depth)) {
        issues.push({ path: `${path}/${key}`, message: 'is not an allowed property name' });
        continue;
      }
      const propertySchema = Object.hasOwn(properties, key) ? properties[key] : undefined;
      if (propertySchema) {
        if (propertyValue !== undefined) {
          validateNode(propertySchema, propertyValue, `${path}/${key}`, issues, root, depth + 1);
        }
      } else if (schema.additionalProperties === false) {
        issues.push({ path: `${path}/${key}`, message: 'is not an allowed property' });
      } else if (typeof schema.additionalProperties === 'object') {
        validateNode(
          schema.additionalProperties,
          propertyValue,
          `${path}/${key}`,
          issues,
          root,
          depth + 1,
        );
      }
    }
  }
}

function isMultipleOf(value: number, divisor: number): boolean {
  const quotient = value / divisor;
  return Math.abs(quotient - Math.round(quotient)) < 1e-9;
}

/** JSON with object keys sorted, so equal values compare equal whatever their key order. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, child: unknown) =>
    isPlainObject(child)
      ? Object.fromEntries(Object.entries(child).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : child,
  );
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
  return stableJson(a) === stableJson(b);
}
