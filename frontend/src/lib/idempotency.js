// Idempotency ownership: the module holds intent -> {key, fingerprint, ownerId}.
// Same scope + same payload + same owner reuses the key (safe retry); a changed
// payload rotates it; success clears the intent so the next action starts fresh.
// Intents are per-account: session.js invokes the registered reset hook on
// account change / sign-out / superseded refresh, so a previous account's
// keys can never be replayed by the next account in this tab. The owner stamp
// also guards the in-flight race: a late success for account A must not clear
// a fresh same-scope intent written by account B after A started.

import { newRandomId } from './id.js';
import { stableStringify } from './fetchHelpers.js';
import { captureIdentity, onSessionReset } from './session.js';
import { request } from './transport.js';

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

// Accepts a captured identity snapshot or a bare userId (null = anonymous).
// Omitted owner defaults to the current snapshot's user, so a legacy
// zero-owner call can only ever clear the current account's own intent.
function ownerIdOf(identity) {
  if (identity === undefined) return captureIdentity().userId;
  if (identity && typeof identity === 'object') return identity.userId ?? null;
  return identity;
}

function clearIntent(scope, identity, expectedKey) {
  const ownerId = ownerIdOf(identity);
  const existing = intentGet(scope);
  // Strict owner match (legacy owner-less records match nobody), plus an
  // optional expected-key compare so a stale success cannot delete a newer
  // intent that replaced this call's record under the same scope/owner.
  if (!existing || existing.ownerId !== ownerId) return;
  if (expectedKey !== undefined && existing.key !== expectedKey) return;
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

function keyForIntent(scope, payload, ownerId) {
  const fingerprint = stableStringify(payload ?? {});
  const existing = intentGet(scope);
  if (existing?.key && existing.ownerId === ownerId && existing.fingerprint === fingerprint) return existing.key;
  const key = newRandomId('idem');
  intentSet(scope, { key, fingerprint, ownerId });
  return key;
}

export async function idempotentPost(path, body, { scope, signal } = {}) {
  // Snapshot the owner at write time: by the time the POST resolves, the
  // signed-in account may have changed, and the clear below must only
  // remove this call's own record.
  const identity = captureIdentity();
  const idempotencyKey = keyForIntent(scope, body, identity.userId);
  const result = await request(path, { method: 'POST', body, auth: true, signal, idempotencyKey });
  clearIntent(scope, identity, idempotencyKey);
  return result.data;
}


onSessionReset(clearAllIntents);
