// Random id generation (crypto utilities — not formatting; format.js owns
// display formatting only). The prefix is always honoured so the shape of
// an id never depends on whether crypto.randomUUID happens to exist.

function randomHex(bytes) {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const arr = new Uint8Array(bytes);
    crypto.getRandomValues(arr);
    return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

export function newRandomId(prefix) {
  const id = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : randomHex(16);
  return prefix ? `${prefix}-${id}` : id;
}

export function newIdempotencyKey() {
  return newRandomId('idem');
}
