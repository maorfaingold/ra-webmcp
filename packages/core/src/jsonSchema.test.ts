import { describe, expect, it } from 'vitest';

import { formatIssues, validateInput, type JsonSchema } from './jsonSchema.js';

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
