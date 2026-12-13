import { describe, expect, it } from 'vitest';
import { abortError, stableStringify, throwIfAborted } from './fetchHelpers.js';

describe('stableStringify', () => {
  it('sorts object keys recursively', () => {
    expect(stableStringify({ b: 1, a: { d: 4, c: 3 } })).toBe('{"a":{"c":3,"d":4},"b":1}');
  });

  it('drops undefined object values (JSON body semantics)', () => {
    // Regression: the idempotency copy once kept undefined as null while the
    // cache-key copy dropped it — a payload gaining `key: undefined`
    // between retries rotated the idempotency key. One implementation now.
    expect(stableStringify({ a: 1, b: undefined })).toBe(stableStringify({ a: 1 }));
    expect(stableStringify({ a: 1, b: undefined })).toBe('{"a":1}');
  });

  it('keeps array order and nulls undefined elements', () => {
    expect(stableStringify([1, undefined, 3])).toBe('[1,null,3]');
    expect(stableStringify([{ b: 1, a: 2 }])).toBe('[{"a":2,"b":1}]');
  });

  it('serializes primitives like JSON', () => {
    expect(stableStringify('x')).toBe('"x"');
    expect(stableStringify(null)).toBe('null');
    expect(stableStringify(undefined)).toBe('null');
    expect(stableStringify(true)).toBe('true');
  });
});

describe('abortError / throwIfAborted', () => {
  it('prefers the signal abort reason when present', () => {
    const reason = new Error('custom');
    reason.name = 'AbortError';
    expect(abortError({ reason })).toBe(reason);
    expect(() => throwIfAborted({ aborted: true, reason })).toThrow(reason);
  });

  it('mints a standard AbortError without a reason', () => {
    const error = abortError(null);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('AbortError');
    expect(abortError(undefined).name).toBe('AbortError');
  });

  it('does not throw for non-aborted signals', () => {
    expect(() => throwIfAborted({ aborted: false })).not.toThrow();
    expect(() => throwIfAborted(null)).not.toThrow();
  });
});
