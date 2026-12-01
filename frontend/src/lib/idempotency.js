const PREFIX = 'evride:idem:';

function storageKey(scope, id) {
  return `${PREFIX}${scope}:${id}`;
}

// Stable across reloads: retry of the same action reuses the same key.
export function getIdempotencyKey(scope, id) {
  const key = storageKey(scope, id);
  let value = null;
  try { value = sessionStorage.getItem(key); } catch { /* storage disabled */ }
  if (!value) {
    value = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `idem-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try { sessionStorage.setItem(key, value); } catch { /* storage disabled */ }
  }
  return value;
}

export function clearIdempotencyKey(scope, id) {
  try { sessionStorage.removeItem(storageKey(scope, id)); } catch { /* storage disabled */ }
}

// After a successful action, drop the old key so the next action starts fresh.
export function nextIdempotencyKey(scope, id) {
  clearIdempotencyKey(scope, id);
  return getIdempotencyKey(scope, id);
}

export function clearAllIdempotencyKeys() {
  try {
    const keys = Object.keys(sessionStorage).filter((key) => key.startsWith(PREFIX));
    keys.forEach((key) => sessionStorage.removeItem(key));
  } catch { /* storage disabled */ }
}
