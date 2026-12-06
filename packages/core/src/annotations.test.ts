import { describe, expect, it } from 'vitest';

import { toolAnnotations } from './annotations.js';

describe('toolAnnotations', () => {
  it('marks reads and navigation read-only', () => {
    expect(toolAnnotations({ kind: 'read' })).toEqual({ readOnlyHint: true });
    expect(toolAnnotations({ kind: 'navigate' })).toEqual({ readOnlyHint: true });
  });

  it('gives form filling no hint: it changes the screen, not data', () => {
    expect(toolAnnotations({ kind: 'fill' })).toEqual({});
  });

  it('marks consequential writes, but not undoable ones', () => {
    expect(toolAnnotations({ kind: 'write', consequential: true })).toEqual({
      consequentialHint: true,
    });
    expect(toolAnnotations({ kind: 'write', consequential: false })).toEqual({});
  });

  it('adds untrustedContentHint when the tool returns user-written text', () => {
    expect(toolAnnotations({ kind: 'read', untrustedContent: true })).toEqual({
      readOnlyHint: true,
      untrustedContentHint: true,
    });
  });
});
