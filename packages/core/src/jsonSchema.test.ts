import { describe, expect, it } from 'vitest';

import {
  assertSupportedSchema,
  formatIssues,
  validateInput,
  type JsonSchema,
} from './jsonSchema.js';

const searchSchema: JsonSchema = {
  type: 'object',
  properties: {
    q: { type: 'string', minLength: 1, maxLength: 200 },
    status: { type: 'string', enum: ['ordered', 'delivered', 'cancelled'] },
    page: { type: 'integer', minimum: 1 },
    perPage: { type: 'integer', minimum: 1, maximum: 25 },
    ids: { type: 'array', items: { type: ['string', 'integer'] }, maxItems: 3 },
    sort: {
      type: 'object',
      properties: { field: { type: 'string' }, order: { enum: ['ASC', 'DESC'] } },
      required: ['field'],
      additionalProperties: false,
    },
    date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    returned: { anyOf: [{ type: 'boolean' }, { type: 'null' }] },
  },
  additionalProperties: false,
};

describe('validateInput', () => {
  it('accepts valid input', () => {
    expect(
      validateInput(searchSchema, {
        q: 'poster',
        status: 'ordered',
        page: 2,
        perPage: 25,
        ids: ['a', 3],
        sort: { field: 'date', order: 'DESC' },
        date: '2026-12-06',
        returned: null,
      }),
    ).toEqual([]);
    expect(validateInput(searchSchema, {})).toEqual([]);
  });

  it('treats undefined properties as absent', () => {
    expect(validateInput(searchSchema, { q: undefined })).toEqual([]);
  });

  it('reports each problem with its path', () => {
    const issues = validateInput(searchSchema, {
      q: '',
      status: 'lost',
      page: 1.5,
      perPage: 100,
      ids: ['a', true, 'c', 'd'],
      sort: { order: 'UP', extra: 1 },
      date: '06/12/2026',
      returned: 'yes',
      admin: true,
    });
    expect(issues).toEqual([
      { path: '/q', message: 'must have at least 1 characters' },
      { path: '/status', message: 'must be one of "ordered", "delivered", "cancelled"' },
      { path: '/page', message: 'must be integer' },
      { path: '/perPage', message: 'must be at most 25' },
      { path: '/ids', message: 'must have at most 3 items' },
      { path: '/ids/1', message: 'must be string or integer' },
      { path: '/sort/field', message: 'is required' },
      { path: '/sort/order', message: 'must be one of "ASC", "DESC"' },
      { path: '/sort/extra', message: 'is not an allowed property' },
      { path: '/date', message: 'must match ^\\d{4}-\\d{2}-\\d{2}$' },
      { path: '/returned', message: 'does not match any allowed shape' },
      { path: '/admin', message: 'is not an allowed property' },
    ]);
  });

  it('rejects non-objects, arrays and NaN where objects and numbers are expected', () => {
    expect(validateInput({ type: 'object' }, [])).toEqual([
      { path: '', message: 'must be object' },
    ]);
    expect(validateInput({ type: 'object' }, null)).toHaveLength(1);
    expect(validateInput({ type: 'number' }, Number.NaN)).toHaveLength(1);
  });

  it('validates additionalProperties schemas', () => {
    const schema: JsonSchema = { type: 'object', additionalProperties: { type: 'string' } };
    expect(validateInput(schema, { a: 'x' })).toEqual([]);
    expect(validateInput(schema, { a: 1 })).toEqual([{ path: '/a', message: 'must be string' }]);
  });

  it('checks const', () => {
    expect(validateInput({ const: 'list' }, 'list')).toEqual([]);
    expect(validateInput({ const: 'list' }, 'edit')).toEqual([
      { path: '', message: 'must be "list"' },
    ]);
  });
});

describe('validateInput: keywords that schema converters emit', () => {
  it('checks exclusiveMinimum, exclusiveMaximum and multipleOf', () => {
    const schema: JsonSchema = {
      type: 'number',
      exclusiveMinimum: 0,
      exclusiveMaximum: 100,
      multipleOf: 0.5,
    };
    expect(validateInput(schema, 2.5)).toEqual([]);
    expect(validateInput(schema, 0)).toEqual([{ path: '', message: 'must be greater than 0' }]);
    expect(validateInput(schema, 100)).toEqual([{ path: '', message: 'must be less than 100' }]);
    expect(validateInput(schema, 0.3)).toEqual([
      { path: '', message: 'must be a multiple of 0.5' },
    ]);
  });

  it('checks oneOf: exactly one option must match', () => {
    const schema: JsonSchema = { oneOf: [{ type: 'string' }, { type: 'integer' }] };
    expect(validateInput(schema, 'a')).toEqual([]);
    expect(validateInput(schema, { evil: true })).toEqual([
      { path: '', message: 'does not match any allowed shape' },
    ]);
    const overlapping: JsonSchema = { oneOf: [{ type: 'number' }, { type: 'integer' }] };
    expect(validateInput(overlapping, 3)).toEqual([
      { path: '', message: 'matches more than one allowed shape' },
    ]);
  });

  it('checks allOf and not', () => {
    const schema: JsonSchema = { allOf: [{ type: 'string' }, { maxLength: 3 }] };
    expect(validateInput(schema, 'abc')).toEqual([]);
    expect(validateInput(schema, 'toolong')).toEqual([
      { path: '', message: 'must have at most 3 characters' },
    ]);
    expect(validateInput({ not: { const: 'admin' } }, 'admin')).toEqual([
      { path: '', message: 'matches a shape that is not allowed' },
    ]);
    expect(validateInput({ not: { const: 'admin' } }, 'user')).toEqual([]);
  });

  it('checks uniqueItems, minProperties and maxProperties', () => {
    expect(validateInput({ type: 'array', uniqueItems: true }, [1, 2])).toEqual([]);
    expect(validateInput({ type: 'array', uniqueItems: true }, [{ a: 1 }, { a: 1 }])).toEqual([
      { path: '', message: 'must not contain duplicate items' },
    ]);
    const schema: JsonSchema = { type: 'object', minProperties: 1, maxProperties: 2 };
    expect(validateInput(schema, {})).toEqual([
      { path: '', message: 'must have at least 1 properties' },
    ]);
    expect(validateInput(schema, { a: 1, b: 2, c: 3 })).toEqual([
      { path: '', message: 'must have at most 2 properties' },
    ]);
  });

  it('checks propertyNames, as converters emit for records', () => {
    const schema: JsonSchema = {
      type: 'object',
      propertyNames: { type: 'string', pattern: '^[a-z]+$' },
      additionalProperties: { type: 'number' },
    };
    expect(validateInput(schema, { abc: 1 })).toEqual([]);
    expect(validateInput(schema, { ABC: 1 })).toEqual([
      { path: '/ABC', message: 'is not an allowed property name' },
    ]);
  });

  it('follows $ref into the schema’s own $defs and definitions', () => {
    const schema: JsonSchema = {
      type: 'object',
      properties: {
        from: { $ref: '#/$defs/day' },
        to: { $ref: '#/definitions/day' },
      },
      $defs: { day: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } },
      definitions: { day: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } },
    };
    expect(validateInput(schema, { from: '2026-12-01', to: '2026-12-08' })).toEqual([]);
    expect(validateInput(schema, { from: 42, to: 'soon' })).toEqual([
      { path: '/from', message: 'must be string' },
      { path: '/to', message: 'must match ^\\d{4}-\\d{2}-\\d{2}$' },
    ]);
  });

  it('follows a $ref to the root, for recursive schemas', () => {
    const tree: JsonSchema = {
      type: 'object',
      properties: { name: { type: 'string' }, children: { type: 'array', items: { $ref: '#' } } },
      additionalProperties: false,
    };
    expect(validateInput(tree, { name: 'a', children: [{ name: 'b', children: [] }] })).toEqual([]);
    expect(validateInput(tree, { children: [{ name: 1 }] })).toEqual([
      { path: '/children/0/name', message: 'must be string' },
    ]);
  });
});

describe('assertSupportedSchema', () => {
  it('accepts the validated keywords and annotations', () => {
    expect(() => assertSupportedSchema(searchSchema)).not.toThrow();
    expect(() =>
      assertSupportedSchema({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        $id: 'x',
        $comment: 'c',
        type: 'object',
        title: 't',
        description: 'd',
        properties: {
          email: { type: 'string', format: 'email', examples: ['a@b.c'], deprecated: false },
          n: { type: 'number', exclusiveMinimum: 0, default: 1, readOnly: false, writeOnly: false },
        },
      }),
    ).not.toThrow();
  });

  it('refuses keywords it cannot validate, naming each with its path', () => {
    expect(() =>
      assertSupportedSchema({
        type: 'object',
        properties: { pair: { type: 'array', prefixItems: [{ type: 'string' }] } },
        if: { required: ['a'] },
      } as JsonSchema),
    ).toThrow(
      new TypeError(
        'Unsupported JSON Schema keywords in inputSchema: /properties/pair/prefixItems, /if. ra-webmcp cannot validate input against them.',
      ),
    );
  });

  it('refuses tuple items, boolean exclusive bounds and $refs it cannot resolve', () => {
    expect(() => assertSupportedSchema({ items: [{ type: 'string' }] } as JsonSchema)).toThrow(
      /\/items/,
    );
    expect(() =>
      assertSupportedSchema({ exclusiveMinimum: true } as unknown as JsonSchema),
    ).toThrow(/\/exclusiveMinimum/);
    expect(() => assertSupportedSchema({ $ref: 'https://example.com/schema' })).toThrow(/\/\$ref/);
    expect(() => assertSupportedSchema({ $ref: '#/$defs/missing' })).toThrow(/\/\$ref/);
  });

  it('refuses a pattern that is not a valid regular expression', () => {
    expect(() => assertSupportedSchema({ type: 'string', pattern: '([a-z' })).toThrow(/\/pattern/);
  });
});

describe('formatIssues', () => {
  it('joins issues for an error message', () => {
    expect(
      formatIssues([
        { path: '', message: 'must be object' },
        { path: '/id', message: 'is required' },
      ]),
    ).toBe('(input): must be object; /id: is required');
  });
});
