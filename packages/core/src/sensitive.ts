/**
 * A sensitive-field pattern. A string matches a field whose name contains the
 * same words in the same order, whatever the casing or separators: `'api key'`,
 * `'api_key'` and `'apiKey'` all match `apiKey`, `api_key` and `user-api-key`.
 * A RegExp is tested against the raw field name.
 */
export type SensitiveFieldPattern = string | RegExp;

/**
 * Long stems that are sensitive wherever they appear in a name, so names
 * written as one lowercase word (`userpassword`, `accesstoken`, `clientsecret`)
 * are caught too. `secretary` and `tokenizer` are left alone.
 */
const SENSITIVE_STEMS =
  /passw(?:or)?d|passphrase|passcode|secret(?!ar(?:y|ies|iat))|token(?!i[sz])|apikey|accesskey|privatekey|credential|creditcard/i;

/**
 * Field names that are never returned to an agent. Strings match whole words,
 * so `password` also catches `confirm_password` and `passwordHash`, while
 * `passenger` is left alone; a RegExp of long stems also catches names written
 * as one word, such as `userpassword`.
 */
export const DEFAULT_SENSITIVE_FIELDS: readonly SensitiveFieldPattern[] = Object.freeze([
  'password',
  'passwd',
  'passphrase',
  'pwd',
  'secret',
  'token',
  'api key',
  'apikey',
  'private key',
  'access key',
  'authorization',
  'credential',
  'credentials',
  'session id',
  'sid',
  'cookie',
  'otp',
  'pin',
  'mfa',
  'salt',
  'card',
  'credit card',
  'creditcard',
  'pan',
  'cvv',
  'cvc',
  'cvv2',
  'csc',
  'iban',
  'swift',
  'bic',
  'account number',
  'routing number',
  'sort code',
  'ssn',
  'social security',
  'jwt',
  'bearer',
  SENSITIVE_STEMS,
]);

/** Splits a field name into lowercase words: `creditCardNumber` → `['credit', 'card', 'number']`. */
export function fieldNameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Builds a predicate that says whether a field name is sensitive. */
export function createSensitiveFieldMatcher(
  patterns: readonly SensitiveFieldPattern[] = DEFAULT_SENSITIVE_FIELDS,
): (fieldName: string) => boolean {
  const wordPatterns: string[][] = [];
  const regexps: RegExp[] = [];
  for (const pattern of patterns) {
    if (typeof pattern === 'string') {
      const words = fieldNameWords(pattern);
      if (words.length > 0) wordPatterns.push(words);
    } else {
      regexps.push(pattern);
    }
  }

  return (fieldName: string) => {
    if (regexps.some((regexp) => testRegExp(regexp, fieldName))) return true;
    const words = fieldNameWords(fieldName);
    return wordPatterns.some((pattern) => containsSequence(words, pattern));
  };
}

function testRegExp(regexp: RegExp, value: string): boolean {
  // Global and sticky regexps keep state between calls; reset it.
  regexp.lastIndex = 0;
  return regexp.test(value);
}

function containsSequence(words: readonly string[], sequence: readonly string[]): boolean {
  for (let start = 0; start + sequence.length <= words.length; start++) {
    if (sequence.every((word, offset) => words[start + offset] === word)) return true;
  }
  return false;
}
