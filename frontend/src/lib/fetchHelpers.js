// Shared fetch fingerprints and abort-error construction. One home so the
// idempotency intent store and the customer-resource cache key can never
// drift apart again: both fingerprint with the same semantics (object keys
// sorted, `undefined` values dropped — exactly what JSON.stringify does to
// the wire body, so a key that appears/disappears with `undefined` cannot
// rotate an idempotency key or split a cache entry).

export function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

// Prefer the signal's own abort reason (preserves DOMException identity for
// fetch callers); otherwise mint a standard AbortError.
export function abortError(signal) {
  if (signal?.reason) return signal.reason;
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

export function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError(signal);
}
