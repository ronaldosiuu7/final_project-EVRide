// Session ownership: access-token state, cross-tab sync, rolling-session
// refresh and the auth snapshot subscribers. HTTP itself lives in
// transport.js (injected via registerAuthHooks below); idempotency intents
// are cleared through reset hooks so this module never imports the intent
// store. Dependency graph: transport <- session <- idempotency <- endpoints.

import { ApiError, isTerminalAuthError, rawRequest, registerAuthHooks } from './transport.js';
import { newRandomId } from './id.js';

const SESSION_KEY = 'evride.session';
const AUTH_LOCK = 'evride-auth';
const CHANNEL_NAME = 'evride-auth';
const TAB_ID = newRandomId('tab');

// access_token lives only here — never in localStorage/sessionStorage/cookie.
const state = { accessToken: null, user: null, sessionId: null, epoch: null, status: 'idle' };
const listeners = new Set();
let channel = null;
let refreshPromise = null;

function readMeta() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) || '{}'); } catch { return {}; }
}

function writeMeta(patch) {
  try { localStorage.setItem(SESSION_KEY, JSON.stringify({ ...readMeta(), ...patch })); } catch { /* storage disabled */ }
}

export function getSnapshot() {
  return { status: state.status, user: state.user, sessionId: state.sessionId, epoch: state.epoch };
}

// Token/session read access for transport adapters (integrations/apiClient):
// memory-only token, epoch snapshot for request-time identity checks, and
// the logged-out flag so a stale tab never sends another tab's grant.
export function getAccessToken() {
  return readMeta().logged_out ? null : state.accessToken;
}

export function getSessionContext() {
  const meta = readMeta();
  return {
    accessToken: meta.logged_out ? null : state.accessToken,
    sessionId: state.sessionId || meta.session_id || null,
    epoch: state.epoch || meta.epoch || null,
    userId: state.user?.id != null ? String(state.user.id) : null,
    isLoggingOut: Boolean(meta.logged_out),
  };
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  const snapshot = getSnapshot();
  listeners.forEach((listener) => listener(snapshot));
}

// Reset hooks: stores that namespace state per account (idempotency
// intents) register here instead of session importing them. Invoked when
// the signed-in account changes, on clear, and when refresh detects the
// session was superseded by a fresher one.
const sessionResetHooks = new Set();
export function onSessionReset(hook) {
  sessionResetHooks.add(hook);
  return () => sessionResetHooks.delete(hook);
}
function runSessionResetHooks(options) {
  sessionResetHooks.forEach((hook) => {
    try { hook(options); } catch { /* one store must not block session reset */ }
  });
}

// Identity continuity for multi-step page flows: capture the session
// identity before a chain of calls and verify afterwards that the same
// account/session is still signed in before applying results.
export function captureIdentity() {
  return {
    userId: state.user?.id != null ? String(state.user.id) : null,
    sessionId: state.sessionId,
    epoch: state.epoch,
  };
}

export function isSameIdentity(captured) {
  if (!captured) return false;
  const current = captureIdentity();
  return captured.userId === current.userId
    && captured.sessionId === current.sessionId
    && captured.epoch === current.epoch;
}

function getChannel() {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = ({ data }) => {
      if (!data || data.tabId === TAB_ID) return;
      const currentId = state.user?.id != null ? String(state.user.id) : null;
      if (data.type === 'session') {
        // Adopt another tab's grant only for the same account (or when this
        // tab has no signed-in user yet). Never silently switch this tab to a
        // different account: a leftover tab on a shared browser would
        // otherwise start acting as whoever signed in elsewhere.
        const grantId = data.grant?.user?.id != null ? String(data.grant.user.id) : null;
        // A signed-in tab must never adopt a user-less grant: there is no way
        // to tell it belongs to this account, so it reads as a mismatch.
        if (currentId && currentId !== grantId) return;
        if (!grantId && state.epoch && data.epoch && data.epoch !== state.epoch) return;
        applyGrant(data.grant, false);
      } else if (data.type === 'logout') {
        // Clear when the logout belongs to this tab's account (epoch match
        // covers legacy messages without a user id). A stale tab must not
        // keep acting as a user who signed out elsewhere, and logging out
        // one account must never kill a different account's tab.
        const logoutId = data.userId != null ? String(data.userId) : null;
        // A tab that never held a grant must not be able to log peers out:
        // both identifiers null means the sender owned no session to end.
        if (!logoutId && !data.epoch) return;
        if (logoutId && currentId) {
          if (logoutId === currentId) clearSession(false);
        } else if (!data.epoch || !state.epoch || data.epoch === state.epoch) {
          clearSession(false);
        }
      }
    };
  }
  return channel;
}

function withAuthLock(task) {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request(AUTH_LOCK, task);
  }
  return task();
}

export function applyGrant(grant, broadcast = true) {
  if (!grant?.access_token) throw new ApiError(401, 'SESSION_INVALID', 'Phiên đăng nhập không hợp lệ.');
  const previousUserId = state.user?.id != null ? String(state.user.id) : null;
  const nextUserId = grant.user?.id != null ? String(grant.user.id) : null;
  state.accessToken = grant.access_token;
  state.sessionId = grant.session_id || state.sessionId || null;
  state.user = grant.user || state.user || null;
  state.epoch = state.epoch || readMeta().epoch || newRandomId('epoch');
  state.status = 'authenticated';
  // A fresh tab restoring/reloading the same account has no previous user in
  // memory: keep only that owner's pending intents. A real account switch
  // clears everything so a previous account's keys can never be reused.
  if (nextUserId && nextUserId !== previousUserId) {
    runSessionResetHooks(previousUserId === null ? { preserveOwnerId: nextUserId } : undefined);
  }
  writeMeta({ session_id: state.sessionId, epoch: state.epoch, logged_out: false });
  emit();
  if (broadcast) getChannel()?.postMessage({ type: 'session', tabId: TAB_ID, epoch: state.epoch, grant });
}

function resetSessionState() {
  state.accessToken = null;
  state.user = null;
  state.sessionId = null;
  state.epoch = null;
  state.status = 'anonymous';
}

// The live grant as this tab sees it right now, used when a refresh response
// turns out to be stale: callers resume with the session that won, never with
// the superseded grant.
function currentGrant() {
  if (!state.accessToken) return null;
  return {
    access_token: state.accessToken,
    session_id: state.sessionId || readMeta().session_id || null,
    user: state.user,
  };
}

export function clearSession(broadcast = true) {
  const previousEpoch = state.epoch;
  const previousUserId = state.user?.id ?? null;
  resetSessionState();
  runSessionResetHooks();
  try { localStorage.setItem(SESSION_KEY, JSON.stringify({ logged_out: true })); } catch { /* storage disabled */ }
  emit();
  // A tab that never held a grant (both identifiers null) owns no session to
  // end, so it must not broadcast a logout that peers would accept.
  if (broadcast && (previousEpoch != null || previousUserId != null)) {
    getChannel()?.postMessage({ type: 'logout', tabId: TAB_ID, epoch: previousEpoch, userId: previousUserId });
  }
}

// Best-effort user sync. Uses rawRequest (not request) to avoid refresh recursion.
export async function syncUser() {
  if (!state.accessToken) return;
  const identity = {
    accessToken: state.accessToken,
    sessionId: state.sessionId,
    epoch: state.epoch,
    userId: state.user?.id != null ? String(state.user.id) : null,
  };
  try {
    const result = await rawRequest('/users/me', { auth: true });
    const user = result?.data;
    if (user && typeof user === 'object' && user.id) {
      // Discard if the session or user changed while the request was in
      // flight (logout, a different account adopted, a peer rotation):
      // the response describes the old identity, not the current one.
      if (state.accessToken !== identity.accessToken
        || state.sessionId !== identity.sessionId
        || state.epoch !== identity.epoch) return;
      const currentId = state.user?.id != null ? String(state.user.id) : null;
      if (identity.userId && identity.userId !== currentId) return;
      if (currentId && String(user.id) !== currentId) return;
      state.user = user;
      emit();
    }
  } catch { /* the login/refresh grant already carries user data */ }
}

export function applyUser(user) {
  if (!user || typeof user !== 'object') return;
  const currentId = state.user?.id != null ? String(state.user.id) : null;
  if (currentId && user.id != null && String(user.id) !== currentId) return;
  state.user = user;
  emit();
}

export function refreshSession() {
  if (refreshPromise) return refreshPromise;
  // Join the channel before waiting on the lock so a peer rotation or logout
  // broadcast raised while we wait is adopted (or clears us) instead of missed.
  getChannel();
  const tokenBeforeLock = state.accessToken;
  const sessionIdBeforeLock = state.sessionId || readMeta().session_id || null;
  const epochBeforeLock = state.epoch || readMeta().epoch || null;
  refreshPromise = withAuthLock(async () => {
    // Another tab may have rotated the session while we waited for the lock.
    if (state.accessToken && state.accessToken !== tokenBeforeLock) {
      return currentGrant();
    }
    // Recheck fresh meta too: a broadcast may have been missed (no channel,
    // or a peer that wrote meta without this tab ever joining in time).
    const freshMeta = readMeta();
    if (freshMeta.logged_out) {
      clearSession(false);
      throw new ApiError(401, 'SESSION_INVALID', 'Không tìm thấy phiên đăng nhập.');
    }
    const sessionChanged = sessionIdBeforeLock && freshMeta.session_id
      && String(freshMeta.session_id) !== String(sessionIdBeforeLock);
    const epochChanged = epochBeforeLock && freshMeta.epoch
      && String(freshMeta.epoch) !== String(epochBeforeLock);
    if (sessionChanged || epochChanged) {
      // A fresher session exists in meta but its grant was not adopted here:
      // never POST a refresh pinned to the stale session, and never wipe the
      // fresher meta. Settle locally to anonymous instead.
      resetSessionState();
      runSessionResetHooks();
      emit();
      throw new ApiError(401, 'SESSION_INVALID', 'Phiên đăng nhập đã thay đổi.');
    }
    const sessionId = state.sessionId || readMeta().session_id;
    if (!sessionId) {
      clearSession();
      throw new ApiError(401, 'SESSION_INVALID', 'Không tìm thấy phiên đăng nhập.');
    }

    // Pin the exact grant this POST is allowed to replace. A response that
    // answers a superseded request must never overwrite a newer session.
    const pinned = {
      token: state.accessToken,
      sessionId: String(sessionId),
      epoch: state.epoch || freshMeta.epoch || null,
    };
    const isSuperseded = (meta = readMeta()) => state.accessToken !== pinned.token
      || (state.sessionId != null && String(state.sessionId) !== pinned.sessionId)
      || (meta.session_id != null && String(meta.session_id) !== pinned.sessionId)
      || (pinned.epoch != null && state.epoch != null && state.epoch !== pinned.epoch)
      || (pinned.epoch != null && meta.epoch != null && String(meta.epoch) !== String(pinned.epoch));

    let result;
    try {
      result = await rawRequest('/auth/refresh', { method: 'POST', body: {}, csrf: true, session: true });
    } catch (error) {
      // Transient failures (network, timeout, 5xx, 429, 409
      // REFRESH_RETRY_UNAVAILABLE) keep the session and its meta for a later
      // retry; only a terminal code may end it (and broadcast the logout).
      if (!isTerminalAuthError(error)) throw error;
      // A late terminal refresh for a superseded session must not revoke or
      // clear the newer grant that replaced it.
      if (isSuperseded()) throw error;
      if (error.code === 'REFRESH_REUSED') {
        // Reuse detection already revoked the session server-side; one
        // csrf+session POST drops the stale refresh cookie. Best effort only:
        // never retried, and its own failure must not mask the terminal error.
        try {
          await rawRequest('/auth/logout', { method: 'POST', body: {}, csrf: true, session: true });
        } catch { /* best effort */ }
      }
      if (!isSuperseded()) clearSession();
      throw error;
    }

    // Post-response identity check: while the POST was in flight a peer may
    // have rotated or replaced the session, or this tab may have signed out.
    const postMeta = readMeta();
    if (isSuperseded(postMeta)) {
      if (postMeta.logged_out) {
        clearSession(false);
        throw new ApiError(401, 'SESSION_INVALID', 'Không tìm thấy phiên đăng nhập.');
      }
      const live = currentGrant();
      if (live) return live;
      throw new ApiError(401, 'SESSION_INVALID', 'Phiên đăng nhập đã thay đổi.');
    }

    if (!result?.data?.access_token) {
      clearSession();
      throw new ApiError(401, 'SESSION_INVALID', 'Phiên đăng nhập không hợp lệ.');
    }
    applyGrant(result.data, true);
    if (!state.user) await syncUser();
    return result.data;
  }).finally(() => { refreshPromise = null; });
  return refreshPromise;
}

export async function restoreSession() {
  // Join before any refresh below waits on the auth lock.
  getChannel();
  const meta = readMeta();
  if (meta.logged_out || !meta.session_id) {
    // Intents from a previous account in this tab (e.g. before a reload)
    // must not survive into the next account that signs in here.
    runSessionResetHooks();
    resetSessionState();
    emit();
    return;
  }
  // Keep the current identity during revalidation only if it still matches storage.
  if (state.sessionId !== meta.session_id || state.epoch !== meta.epoch) resetSessionState();
  state.status = 'restoring';
  state.sessionId = meta.session_id;
  emit();
  try {
    await refreshSession();
    if (state.status === 'authenticated' && !state.user) await syncUser();
  } catch (error) {
    // A transient refresh failure must not refuse the stored session: the
    // meta stays intact so the next request (or reload) can retry restore.
    // Terminal errors already cleared the session inside refreshSession.
    if (!isTerminalAuthError(error) && state.status === 'restoring') {
      state.status = 'anonymous';
      emit();
    }
  }
}

registerAuthHooks({
  getState: getSessionContext,
  refresh: refreshSession,
  clearSession,
});
