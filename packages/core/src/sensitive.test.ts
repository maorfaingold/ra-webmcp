import { describe, expect, it } from 'vitest';

import {
  createSensitiveFieldMatcher,
  DEFAULT_SENSITIVE_FIELDS,
  fieldNameWords,
} from './sensitive.js';

describe('fieldNameWords', () => {
  it('splits camelCase, snake_case, kebab-case and acronyms', () => {
    expect(fieldNameWords('creditCardNumber')).toEqual(['credit', 'card', 'number']);
    expect(fieldNameWords('api_key')).toEqual(['api', 'key']);
    expect(fieldNameWords('user-API-Key')).toEqual(['user', 'api', 'key']);
    expect(fieldNameWords('IBANCode')).toEqual(['iban', 'code']);
  });
});

describe('createSensitiveFieldMatcher (defaults)', () => {
  const isSensitive = createSensitiveFieldMatcher();

  it.each([
    'password',
    'Password',
    'confirm_password',
    'passwordHash',
    'pwd',
    'secret',
    'clientSecret',
    'token',
    'access_token',
    'refreshToken',
    'apiKey',
    'api_key',
    'APIKEY',
    'private_key',
    'awsAccessKey',
    'authorization',
    'credentials',
    'session_id',
    'card',
    'cardNumber',
    'credit_card',
    'creditcard',
    'cvv',
    'CVC',
    'iban',
    'IBAN',
    'swift',
    'account_number',
    'routingNumber',
    'ssn',
    'pin',
    'otp',
    'mfa_secret',
    // Names written as one lowercase word, with no separators to split on.
    'userpassword',
    'newpassword',
    'oldpasswd',
    'accesstoken',
    'authtoken',
    'apitoken',
    'clientsecret',
    'myapikey',
    'awsaccesskey',
    'privatekeypem',
    'usercredentials',
    'creditcardnumber',
    'passcode',
    'jwt',
    'bearer',
  ])('treats %s as sensitive', (name) => {
    expect(isSensitive(name)).toBe(true);
  });

  it.each([
    'id',
    'email',
    'first_name',
    'passenger',
    'compass',
    'author',
    'authorId',
    'tokenizer_version',
    'cards_count_label',
    'discard',
    'pinned',
    'shipping_address',
    'total',
    'session_count',
    'secretary',
    'secretariat_name',
    'tokenized_title',
  ])('leaves %s alone', (name) => {
    expect(isSensitive(name)).toBe(false);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(DEFAULT_SENSITIVE_FIELDS)).toBe(true);
  });
});

describe('createSensitiveFieldMatcher (custom)', () => {
  it('extends the defaults', () => {
    const isSensitive = createSensitiveFieldMatcher([...DEFAULT_SENSITIVE_FIELDS, 'vat number']);
    expect(isSensitive('vatNumber')).toBe(true);
    expect(isSensitive('password')).toBe(true);
  });

  it('supports RegExps, including stateful ones', () => {
    const isSensitive = createSensitiveFieldMatcher([/^internal_/g]);
    expect(isSensitive('internal_note')).toBe(true);
    expect(isSensitive('internal_note')).toBe(true);
    expect(isSensitive('note')).toBe(false);
  });
});
