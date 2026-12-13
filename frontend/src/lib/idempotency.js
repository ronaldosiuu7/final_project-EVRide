// Idempotency ownership: the module holds intent -> {key, fingerprint}.
// Same scope + same payload reuses the key (safe retry); a changed payload
// rotates it; success clears the intent so the next action starts fresh.
// Intents are per-account: session.js invokes the registered reset hook on
// account change / sign-out / superseded refresh, so a previous account's
// keys can never be replayed by the next account in this tab.

import { newIdempotencyKey } from './id.js';
import { stableStringify } from './fetchHelpers.js';
import { onSessionReset } from './session.js';
import { request } from './transport.js';

// Idempotency ownership: the module holds intent -> {key, fingerprint}.
// Same scope + same payload reuses the key (safe retry); a changed payload rotates it;
// success clears the intent so the next action starts fresh.
const IDEM_PREFIX = 'evride:idem:';
const intentMemory = new Map();

function intentGet(scope) {
  if (intentMemory.has(scope)) return intentMemory.get(scope);
  try {
    const raw = sessionStorage.getItem(`${IDEM_PREFIX}${scope}`);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function intentSet(scope, record) {
  intentMemory.set(scope, record);
  try { sessionStorage.setItem(`${IDEM_PREFIX}${scope}`, JSON.stringify(record)); } catch { /* storage disabled */ }
}

function clearIntent(scope) {
  intentMemory.delete(scope);
  try { sessionStorage.removeItem(`${IDEM_PREFIX}${scope}`); } catch { /* storage disabled */ }
}

function clearAllIntents() {
  intentMemory.clear();
  try {
    Object.keys(sessionStorage).filter((key) => key.startsWith(IDEM_PREFIX))
      .forEach((key) => sessionStorage.removeItem(key));
  } catch { /* storage disabled */ }
}

function keyForIntent(scope, payload) {
  const fingerprint = stableStringify(payload ?? {});
  const existing = intentGet(scope);
  if (existing?.key && existing.fingerprint === fingerprint) return existing.key;
  const key = newIdempotencyKey();
  intentSet(scope, { key, fingerprint });
  return key;
}

export async function idempotentPost(path, body, { scope, signal } = {}) {
  const idempotencyKey = keyForIntent(scope, body);
  const result = await request(path, { method: 'POST', body, auth: true, signal, idempotencyKey });
  clearIntent(scope);
  return result.data;
}


onSessionReset(clearAllIntents);
