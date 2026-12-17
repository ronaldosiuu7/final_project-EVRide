import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTH_STORAGE_KEY,
  createAuthSessionManager,
} from '../src/integrations/authSession.js';
import {
  PORTAL_SESSION_KEY,
  installPortalSessionBridge,
  reconcileStoredSessionMetadata,
} from '../src/integrations/portalSessionBridge.js';
import { applyGrant, clearSession, getBridgeState } from '../src/lib/api.js';

const UUID_1 = '11111111-2222-4333-8444-555555555551';
const UUID_2 = '22222222-3333-4444-8555-666666666662';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

test('reconcileStoredSessionMetadata mirrors missing localStorage session metadata and respects logging_out tombstones', () => {
  const storage = createMemoryStorage();

  // Case 1: Ops session exists -> mirrored to Portal storage without access_token
  storage.setItem(
    AUTH_STORAGE_KEY,
    JSON.stringify({ session_id: UUID_1, epoch: 'ep-1', logging_out: false })
  );
  reconcileStoredSessionMetadata(storage);
  assert.deepEqual(JSON.parse(storage.getItem(PORTAL_SESSION_KEY)), {
    session_id: UUID_1,
    epoch: 'ep-1',
    logged_out: false,
  });

  // Case 2: Portal session exists alone -> mirrored to Ops storage
  storage.clear();
  storage.setItem(
    PORTAL_SESSION_KEY,
    JSON.stringify({ session_id: UUID_2, epoch: 'ep-2', logged_out: false })
  );
  reconcileStoredSessionMetadata(storage);
  assert.deepEqual(JSON.parse(storage.getItem(AUTH_STORAGE_KEY)), {
    session_id: UUID_2,
    epoch: 'ep-2',
    logging_out: false,
  });

  // Case 3: logging_out tombstone marks partner key logged_out so stale session cannot resurrect
  storage.setItem(
    AUTH_STORAGE_KEY,
    JSON.stringify({ session_id: UUID_2, epoch: 'ep-2', logging_out: true })
  );
  reconcileStoredSessionMetadata(storage);
  assert.deepEqual(JSON.parse(storage.getItem(PORTAL_SESSION_KEY)), {
    logged_out: true,
  });
});

test('installPortalSessionBridge propagates login, user update, and logout bidirectionally in RAM without leaking access_token to storage', () => {
  const originalLocalStorage = globalThis.localStorage;
  const storage = createMemoryStorage();
  globalThis.localStorage = storage;

  const opsManager = createAuthSessionManager({
    storage,
    createChannel: () => null,
    locks: null,
  });
  const uninstall = installPortalSessionBridge({ opsManager, storage, eventTarget: null });

  try {
    // 1. Portal login via applyGrant -> Ops session manager immediately adopts RAM grant
    applyGrant(
      {
        access_token: 'portal-ram-only-access',
        session_id: UUID_1,
        generation: 1,
        user: { id: '10', name: 'Trần Văn Khách', role: 'CUSTOMER', status: 'ACTIVE' },
      },
      false
    );

    const opsAfterPortalLogin = opsManager.getState();
    assert.equal(opsAfterPortalLogin.isAuthenticated, true);
    assert.equal(opsAfterPortalLogin.accessToken, 'portal-ram-only-access');
    assert.equal(opsAfterPortalLogin.sessionId, UUID_1);
    assert.equal(opsAfterPortalLogin.user?.name, 'Trần Văn Khách');

    // Verify access_token is NEVER written to localStorage in either key
    const rawOpsMeta = storage.getItem(AUTH_STORAGE_KEY) || '';
    const rawPortalMeta = storage.getItem(PORTAL_SESSION_KEY) || '';
    assert.doesNotMatch(rawOpsMeta, /portal-ram-only-access/);
    assert.doesNotMatch(rawPortalMeta, /portal-ram-only-access/);

    // 2. Ops session manager adopts newer grant -> Portal api.js immediately adopts RAM grant
    opsManager.adoptExternalGrant(
      {
        access_token: 'ops-ram-only-access-v2',
        session_id: UUID_2,
        generation: 2,
        user: { id: '2', name: 'Nguyễn Quản Lý', role: 'MANAGER', status: 'ACTIVE' },
      },
      'epoch-shared-200'
    );

    const portalState = getBridgeState();
    assert.equal(portalState.accessToken, 'ops-ram-only-access-v2');
    assert.equal(portalState.sessionId, UUID_2);
    assert.equal(portalState.user?.role, 'MANAGER');

    // 3. Portal clearSession -> Ops session manager clears RAM session immediately
    clearSession(false);
    assert.equal(opsManager.getState().isAuthenticated, false);
    assert.equal(opsManager.getState().accessToken, null);
    assert.equal(getBridgeState().accessToken, null);
  } finally {
    uninstall();
    clearSession(false);
    opsManager.destroy?.();
    globalThis.localStorage = originalLocalStorage;
  }
});
