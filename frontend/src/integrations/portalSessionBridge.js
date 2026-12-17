// Cầu nối đồng bộ phiên đăng nhập hai chiều giữa hai khu vực của ứng dụng EVRide:
// - Khu vực vận hành & trang /login, /register (`integrations/authSession.js` -> `evride_auth_session`)
// - Khu vực khách hàng Landing, Bản đồ & /app/* (`lib/api.js` -> `evride.session`)

import {
  AUTH_STORAGE_KEY,
  getDefaultAuthSessionManager,
  readStoredSessionMeta,
  writeStoredSessionMeta,
} from './authSession.js';
import {
  applyGrant,
  clearSession,
  getBridgeState,
  subscribe as subscribePortalSession,
} from '../lib/api.js';

export const PORTAL_SESSION_KEY = 'evride.session';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getDefaultStorage() {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function readPortalMeta(storage) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PORTAL_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writePortalMeta(storage, { session_id, epoch, logged_out = false }) {
  if (!storage) return;
  try {
    if (logged_out) {
      storage.setItem(PORTAL_SESSION_KEY, JSON.stringify({ logged_out: true }));
      return;
    }
    if (!session_id) return;
    storage.setItem(
      PORTAL_SESSION_KEY,
      JSON.stringify({
        session_id: String(session_id),
        epoch: String(epoch || 'portal-epoch'),
        logged_out: false,
      })
    );
  } catch {
    // Bỏ qua nếu trình duyệt chặn localStorage.
  }
}

export function reconcileStoredSessionMetadata(storage = getDefaultStorage()) {
  if (!storage) return;
  const opsMeta = readStoredSessionMeta(storage);
  const portalMeta = readPortalMeta(storage);

  if (opsMeta?.logging_out) {
    if (portalMeta && !portalMeta.logged_out) {
      writePortalMeta(storage, { logged_out: true });
    }
    return;
  }

  if (opsMeta && !opsMeta.logging_out) {
    if (
      !portalMeta ||
      portalMeta.logged_out ||
      String(portalMeta.session_id || '') !== opsMeta.session_id
    ) {
      writePortalMeta(storage, {
        session_id: opsMeta.session_id,
        epoch: opsMeta.epoch,
        logged_out: false,
      });
    }
    return;
  }

  if (
    portalMeta &&
    !portalMeta.logged_out &&
    portalMeta.session_id &&
    UUID_PATTERN.test(String(portalMeta.session_id)) &&
    !opsMeta
  ) {
    writeStoredSessionMeta(storage, {
      session_id: String(portalMeta.session_id),
      epoch: String(portalMeta.epoch || 'portal-epoch'),
      logging_out: false,
    });
  }
}

export function installPortalSessionBridge({
  opsManager = getDefaultAuthSessionManager(),
  storage = getDefaultStorage(),
  eventTarget = typeof window !== 'undefined' ? window : null,
} = {}) {
  let syncing = false;
  const withSyncGuard = (fn) => {
    if (syncing) return;
    syncing = true;
    try {
      fn();
    } finally {
      syncing = false;
    }
  };

  reconcileStoredSessionMetadata(storage);

  const initialOps = opsManager.getState();
  const initialPortal = getBridgeState();
  const initialOpsMeta = readStoredSessionMeta(storage);
  const initialPortalMeta = readPortalMeta(storage);

  let opsHadActiveSession = Boolean(
    initialOps.isAuthenticated || (initialOpsMeta && !initialOpsMeta.logging_out)
  );
  let portalHadActiveSession = Boolean(
    initialPortal.status === 'authenticated' ||
      (initialPortalMeta?.session_id && !initialPortalMeta.logged_out)
  );

  withSyncGuard(() => {
    if (
      initialOps.isAuthenticated &&
      initialOps.accessToken &&
      initialOps.user &&
      initialOps.sessionId
    ) {
      applyGrant(
        {
          access_token: initialOps.accessToken,
          session_id: initialOps.sessionId,
          user: initialOps.user,
        },
        false,
        { epoch: initialOps.epoch, skipNextRestore: true }
      );
      portalHadActiveSession = true;
    } else if (
      initialPortal.status === 'authenticated' &&
      initialPortal.accessToken &&
      initialPortal.user &&
      UUID_PATTERN.test(String(initialPortal.sessionId || ''))
    ) {
      opsManager.adoptExternalGrant(
        {
          access_token: initialPortal.accessToken,
          session_id: initialPortal.sessionId,
          user: initialPortal.user,
        },
        initialPortal.epoch || 'portal-epoch'
      );
      opsHadActiveSession = true;
    }
  });

  const unsubscribeOps = opsManager.subscribe((nextOps) => {
    withSyncGuard(() => {
      if (nextOps.isAuthenticated && nextOps.accessToken && nextOps.user && nextOps.sessionId) {
        opsHadActiveSession = true;
        portalHadActiveSession = true;
        applyGrant(
          {
            access_token: nextOps.accessToken,
            session_id: nextOps.sessionId,
            user: nextOps.user,
          },
          false,
          { epoch: nextOps.epoch, skipNextRestore: true }
        );
        return;
      }

      if (!nextOps.isAuthenticated && !nextOps.isBootstrapping && opsHadActiveSession) {
        opsHadActiveSession = false;
        portalHadActiveSession = false;
        const portalNow = getBridgeState();
        const portalMeta = readPortalMeta(storage);
        if (portalNow.sessionId || (portalMeta?.session_id && !portalMeta.logged_out)) {
          clearSession(false);
        } else {
          writePortalMeta(storage, { logged_out: true });
        }
      }
    });
  });

  const unsubscribePortal = subscribePortalSession(() => {
    withSyncGuard(() => {
      const nextPortal = getBridgeState();
      if (
        nextPortal.status === 'authenticated' &&
        nextPortal.accessToken &&
        nextPortal.user &&
        nextPortal.sessionId
      ) {
        portalHadActiveSession = true;
        if (UUID_PATTERN.test(String(nextPortal.sessionId))) {
          opsManager.adoptExternalGrant(
            {
              access_token: nextPortal.accessToken,
              session_id: nextPortal.sessionId,
              user: nextPortal.user,
            },
            nextPortal.epoch || 'portal-epoch'
          );
          opsHadActiveSession = true;
        }
        return;
      }

      if (nextPortal.status === 'anonymous' && (portalHadActiveSession || nextPortal.loggedOut)) {
        portalHadActiveSession = false;
        if (opsHadActiveSession || readStoredSessionMeta(storage)) {
          opsManager.clearLocalSession();
          opsHadActiveSession = false;
        }
      }
    });
  });

  const handleStorageEvent = (event) => {
    if (!event || !storage) return;
    withSyncGuard(() => {
      if (event.key === AUTH_STORAGE_KEY) {
        const opsMeta = readStoredSessionMeta(storage);
        if (!opsMeta || opsMeta.logging_out) {
          opsHadActiveSession = false;
          portalHadActiveSession = false;
          clearSession(false);
        } else {
          opsHadActiveSession = true;
          writePortalMeta(storage, {
            session_id: opsMeta.session_id,
            epoch: opsMeta.epoch,
            logged_out: false,
          });
        }
      } else if (event.key === PORTAL_SESSION_KEY) {
        const portalMeta = readPortalMeta(storage);
        if (!portalMeta || portalMeta.logged_out || !portalMeta.session_id) {
          portalHadActiveSession = false;
          opsHadActiveSession = false;
          opsManager.clearLocalSession();
        } else if (UUID_PATTERN.test(String(portalMeta.session_id))) {
          portalHadActiveSession = true;
          writeStoredSessionMeta(storage, {
            session_id: String(portalMeta.session_id),
            epoch: String(portalMeta.epoch || 'portal-epoch'),
            logging_out: false,
          });
        }
      }
    });
  };

  eventTarget?.addEventListener?.('storage', handleStorageEvent);

  return () => {
    unsubscribeOps();
    unsubscribePortal();
    eventTarget?.removeEventListener?.('storage', handleStorageEvent);
  };
}
