import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ApiError,
  apiRequest,
  resetPlatformApi,
} from '../src/integrations/apiClient.js';
import { api } from '../src/lib/api.js';
import { ApiError as LibApiError } from '../src/lib/transport.js';
import {
  applyGrant,
  clearSession,
  getAccessToken,
  getSnapshot,
  onSessionReset,
  refreshSession,
  restoreSession,
} from '../src/lib/session.js';
// changeMyPassword was deleted from services/accountsApi.js. Its successor,
// lib/auth.jsx changePassword, is module-private (only exposed via React
// context in .jsx) and cannot be imported from this node .mjs harness, so
// REGRESSION #2 exercises its delegate api.changePassword (lib/api facade,
// same endpoint/snake_case payload) instead. The auth.jsx wrapper's own
// success-logout / TOKEN_EXPIRED handling is NOT covered here.

// integrations/authSession.js was deleted (T3 5B): session ownership now lives
// in the lib/session singleton (wired into lib/transport via
// registerAuthHooks). This harness points the same scenarios at lib/session +
// lib/transport/apiClient. There is no createAuthSessionManager, no storage/
// lock/channel/request injection seam, and no per-instance destroy().
//
// Persisted metadata key is module-private in lib/session; mirror the literal
// here so tests can inspect/seed the same non-secret {session_id, epoch,
// logged_out} record. access_token is never persisted.
const SESSION_KEY = 'evride.session';
const AUTH_CHANNEL = 'evride-auth';
const SESSION_UUID_A = 'a1348af3-05a0-4a12-8bc8-657bc97703c0';
const SESSION_UUID_B = 'b2459bf4-16b1-4b23-9cd9-768cd08814d1';

const DEMO_CUSTOMER_A = {
  id: '990001',
  name: 'Nguyen An Demo',
  email: 'an.customer@evride.test',
  role: 'CUSTOMER',
  status: 'ACTIVE',
};

const DEMO_STAFF_B = {
  id: '990006',
  name: 'Demo Staff',
  email: 'staff@evride.test',
  role: 'STAFF',
  status: 'ACTIVE',
};

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
    dumpRaw: () => Object.fromEntries(map.entries()),
  };
}

function resetStorage() {
  globalThis.localStorage = createMemoryStorage();
  globalThis.sessionStorage = createMemoryStorage();
}

function readStoredMeta(storage = globalThis.localStorage) {
  const raw = storage.getItem(SESSION_KEY);
  return raw ? JSON.parse(raw) : null;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * Async BroadcastChannel hub: postMessage delivers to peers asynchronously
 * (setTimeout), matching the browser contract. lib/session owns one singleton
 * channel per module; tests inspect it as a peer ("another tab").
 */
function createAsyncBroadcastHub() {
  const channelsByName = new Map();
  const pendingTimers = new Set();

  class AsyncBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      this._closed = false;
      this._listeners = new Set();
      if (!channelsByName.has(name)) channelsByName.set(name, new Set());
      channelsByName.get(name).add(this);
    }

    postMessage(data) {
      this._deliverToPeers(data, 0);
    }

    postDelayedMessage(data, delayMs) {
      this._deliverToPeers(data, delayMs);
    }

    _deliverToPeers(data, delayMs) {
      if (this._closed) return;
      const cloned = structuredClone(data);
      const recipients = Array.from(channelsByName.get(this.name) || [])
        .filter((peer) => peer !== this && !peer._closed);
      if (recipients.length === 0) return;
      const timer = setTimeout(() => {
        pendingTimers.delete(timer);
        for (const peer of recipients) {
          if (!peer._closed) peer._dispatch({ data: structuredClone(cloned) });
        }
      }, delayMs);
      pendingTimers.add(timer);
    }

    _dispatch(event) {
      if (typeof this.onmessage === 'function') this.onmessage(event);
      for (const fn of Array.from(this._listeners)) fn(event);
    }

    addEventListener(type, fn) {
      if (type === 'message') this._listeners.add(fn);
    }

    removeEventListener(type, fn) {
      if (type === 'message') this._listeners.delete(fn);
    }

    close() {
      this._closed = true;
      channelsByName.get(this.name)?.delete(this);
      this._listeners.clear();
    }
  }

  return {
    AsyncBroadcastChannel,
    createPeer() {
      const peer = new AsyncBroadcastChannel(AUTH_CHANNEL);
      const received = [];
      peer.onmessage = (event) => received.push(event.data);
      return { peer, received };
    },
    cleanupTimers() {
      for (const timer of pendingTimers) clearTimeout(timer);
      pendingTimers.clear();
    },
  };
}

function createSharedWebLocks() {
  const chains = new Map();
  return {
    async request(name, _options, callback) {
      const fn = typeof _options === 'function' ? _options : callback;
      const prev = chains.get(name) || Promise.resolve();
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const current = prev.then(() => gate);
      chains.set(name, current);
      await prev;
      try {
        return await fn();
      } finally {
        release();
        if (chains.get(name) === current) chains.delete(name);
      }
    },
  };
}

// Browser-like globals for lib/session under node --test.
resetStorage();
const broadcastHub = createAsyncBroadcastHub();
globalThis.BroadcastChannel = broadcastHub.AsyncBroadcastChannel;
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  writable: true,
  value: { locks: createSharedWebLocks() },
});

function beginTest() {
  clearSession(false);
  resetStorage();
  broadcastHub.cleanupTimers();
}

test('login/register obey CSRF/cookie/Origin rules and keep access_token strictly in memory', async () => {
  beginTest();
  const originalFetch = globalThis.fetch;
  const storage = globalThis.localStorage;
  const capturedCalls = [];

  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    capturedCalls.push({ target, options });
    if (target.endsWith('/auth/register')) {
      return jsonResponse({
        data: { user: DEMO_CUSTOMER_A, wallet: { id: '5', balance: '0.00', status: 'ACTIVE' } },
      });
    }
    if (target.endsWith('/auth/login')) {
      return jsonResponse({
        data: {
          access_token: 'ram_only_jwt_gen_0',
          token_type: 'bearer',
          expires_in: 1800,
          access_expires_at: '2026-11-25T12:30:00Z',
          session_id: SESSION_UUID_A,
          generation: 0,
          session_expires_at: '2026-12-25T12:00:00Z',
          user: DEMO_CUSTOMER_A,
        },
      });
    }
    if (target.endsWith('/users/me')) {
      return jsonResponse({ data: DEMO_CUSTOMER_A });
    }
    throw new Error(`Unexpected path: ${target}`);
  };

  try {
    // Form-level trimming lives in RegisterPage/LoginPage; api.register and
    // api.login pass credentials through while preserving password spaces.
    const registerResult = await api.register({
      name: 'Nguyen An Demo',
      email: 'an.customer@evride.test',
      password: '   SpacePass12345!  ',
    });
    assert.equal(registerResult.autoLogin, true);

    const registerCall = capturedCalls.find((call) => call.target.endsWith('/auth/register'));
    assert.ok(registerCall, 'register must call /auth/register');
    assert.equal(registerCall.options.method, 'POST');
    assert.equal(JSON.parse(registerCall.options.body).name, 'Nguyen An Demo');
    assert.equal(JSON.parse(registerCall.options.body).password, '   SpacePass12345!  ');
    assert.equal(registerCall.options.headers.Origin, undefined);
    assert.equal(registerCall.options.headers.origin, undefined);
    assert.equal(registerCall.options.headers['X-EVRide-CSRF'], undefined);
    assert.equal(registerCall.options.credentials, 'same-origin');

    const user = await api.login({
      email: 'an.customer@evride.test',
      password: '   SpacePass12345!  ',
    });
    assert.equal(user.user.id, '990001');
    assert.equal(getAccessToken(), 'ram_only_jwt_gen_0');

    const loginCalls = capturedCalls.filter((call) => call.target.endsWith('/auth/login'));
    const loginCall = loginCalls.at(-1);
    assert.equal(loginCall.options.credentials, 'include');
    assert.equal(loginCall.options.headers['X-EVRide-CSRF'], '1');
    assert.equal(loginCall.options.headers['X-Session-ID'], undefined);
    assert.equal(loginCall.options.headers['X-Requested-With'], undefined);
    assert.equal(loginCall.options.headers.Origin, undefined);
    assert.equal(JSON.parse(loginCall.options.body).password, '   SpacePass12345!  ');

    const rawStorageDump = JSON.stringify(storage.dumpRaw());
    assert.equal(rawStorageDump.includes('ram_only_jwt_gen_0'), false);
    assert.equal(rawStorageDump.includes('an.customer@evride.test'), false);

    const parsedMeta = JSON.parse(storage.getItem(SESSION_KEY));
    assert.deepEqual(Object.keys(parsedMeta).sort(), ['epoch', 'logged_out', 'session_id']);
    assert.equal(parsedMeta.session_id, SESSION_UUID_A);
    assert.equal(parsedMeta.logged_out, false);
  } finally {
    clearSession(false);
    resetStorage();
    resetPlatformApi();
    globalThis.fetch = originalFetch;
  }
});

test('reload restores session via /auth/refresh and interrupted logout stays anonymous without network', async () => {
  beginTest();
  const originalFetch = globalThis.fetch;
  const storage = globalThis.localStorage;
  let refreshCalls = 0;
  let refreshHeaders = null;
  let refreshBody = null;
  let refreshCredentials = null;
  let logoutCalls = 0;

  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/auth/login')) {
      return jsonResponse({
        data: {
          access_token: 'jwt_before_reload',
          session_id: SESSION_UUID_A,
          generation: 0,
          user: DEMO_CUSTOMER_A,
        },
      });
    }
    if (target.endsWith('/users/me')) {
      return jsonResponse({ data: DEMO_CUSTOMER_A });
    }
    if (target.endsWith('/auth/refresh')) {
      refreshCalls += 1;
      refreshHeaders = options.headers;
      refreshBody = options.body;
      refreshCredentials = options.credentials;
      return jsonResponse({
        data: {
          access_token: 'jwt_after_reload_gen_1',
          session_id: SESSION_UUID_A,
          generation: 1,
          user: DEMO_CUSTOMER_A,
        },
      });
    }
    if (target.endsWith('/auth/logout')) {
      logoutCalls += 1;
      return jsonResponse({ data: { logged_out: true } });
    }
    throw new Error(`Unexpected path: ${target}`);
  };

  try {
    await api.login({ email: DEMO_CUSTOMER_A.email, password: 'EVRide-Demo-Only-2026!' });
    assert.equal(getAccessToken(), 'jwt_before_reload');
    const savedMeta = readStoredMeta(storage);
    assert.equal(savedMeta.session_id, SESSION_UUID_A);

    // Simulate a page reload: drop in-memory state, keep the persisted meta.
    clearSession(false);
    assert.equal(getAccessToken(), null);
    assert.equal(getSnapshot().status, 'anonymous');
    storage.setItem(SESSION_KEY, JSON.stringify(savedMeta));

    await restoreSession();
    assert.equal(getSnapshot().status, 'authenticated');
    assert.equal(getSnapshot().user.email, DEMO_CUSTOMER_A.email);
    assert.equal(getAccessToken(), 'jwt_after_reload_gen_1');
    assert.equal(getSnapshot().sessionId, SESSION_UUID_A);
    assert.equal(refreshCalls, 1);
    assert.equal(refreshHeaders['X-EVRide-CSRF'], '1');
    assert.equal(refreshHeaders['X-Session-ID'], SESSION_UUID_A);
    assert.equal(refreshCredentials, 'include');
    assert.deepEqual(JSON.parse(refreshBody), {});

    // Interrupted logout: lib/session treats persisted logged_out=true as
    // already signed out and restores anonymous with no refresh/logout call.
    clearSession(false);
    const refreshCallsBefore = refreshCalls;
    storage.setItem(
      SESSION_KEY,
      JSON.stringify({ session_id: SESSION_UUID_A, epoch: 'interrupted-epoch', logged_out: true })
    );
    await restoreSession();
    assert.equal(getSnapshot().status, 'anonymous');
    assert.equal(getSnapshot().user, null);
    assert.equal(getAccessToken(), null);
    assert.equal(refreshCalls, refreshCallsBefore);
    assert.equal(logoutCalls, 0);
    assert.deepEqual(readStoredMeta(storage), {
      session_id: SESSION_UUID_A,
      epoch: 'interrupted-epoch',
      logged_out: true,
    });
  } finally {
    clearSession(false);
    resetStorage();
    resetPlatformApi();
    globalThis.fetch = originalFetch;
  }
});

test('concurrent 401 TOKEN_EXPIRED requests refresh ONCE; POST topup is never blind-retried and the non-terminal token is retained', async () => {
  beginTest();
  const originalFetch = globalThis.fetch;
  const storage = globalThis.localStorage;
  let refreshCount = 0;
  const seenProtectedAttempts = [];
  const topupAttempts = [];

  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/auth/refresh')) {
      refreshCount += 1;
      await delay(10);
      return jsonResponse({
        data: {
          access_token: `fresh_token_gen_${refreshCount}`,
          session_id: SESSION_UUID_A,
          generation: refreshCount,
          user: DEMO_CUSTOMER_A,
        },
      });
    }
    if (target.endsWith('/wallets/me/topups')) {
      topupAttempts.push({
        auth: options.headers.Authorization,
        idem: options.headers['Idempotency-Key'] || null,
        csrf: options.headers['X-EVRide-CSRF'],
        xrw: options.headers['X-Requested-With'],
      });
      return jsonResponse(
        { error: { code: 'TOKEN_EXPIRED', message: 'Access token đã hết hạn.' } },
        401
      );
    }

    seenProtectedAttempts.push({
      url: target,
      auth: options.headers.Authorization,
    });
    if (options.headers.Authorization === 'Bearer expired_token_gen_0') {
      return jsonResponse(
        { error: { code: 'TOKEN_EXPIRED', message: 'Access token đã hết hạn.' } },
        401
      );
    }
    return jsonResponse({ data: { ok: true, path: target }, meta: null });
  };

  try {
    applyGrant(
      {
        access_token: 'expired_token_gen_0',
        session_id: SESSION_UUID_A,
        generation: 0,
        user: DEMO_CUSTOMER_A,
      },
      false
    );

    // 4 simultaneous non-POST requests carrying the expired token: one shared
    // refreshPromise, one /auth/refresh, each retried once with the new token.
    const results = await Promise.allSettled([
      apiRequest('/wallets/me'),
      apiRequest('/rentals'),
      apiRequest('/users/me'),
      apiRequest('/promotions'),
    ]);

    assert.equal(results.length, 4);
    assert.equal(results.every((result) => result.status === 'fulfilled'), true);
    assert.equal(refreshCount, 1);
    assert.equal(getAccessToken(), 'fresh_token_gen_1');
    assert.equal(
      seenProtectedAttempts.filter((item) => item.auth === 'Bearer expired_token_gen_0').length,
      4
    );
    assert.equal(
      seenProtectedAttempts.filter((item) => item.auth === 'Bearer fresh_token_gen_1').length,
      4
    );

    // POST with 401 TOKEN_EXPIRED is never blind-retried: one attempt, no
    // refresh, CSRF header (never X-Requested-With), and the session is
    // retained — TOKEN_EXPIRED is not in TERMINAL_AUTH_ERROR_CODES
    // (src/lib/transport.js), so only terminal codes clear it.
    clearSession(false);
    applyGrant(
      {
        access_token: 'expired_token_gen_0',
        session_id: SESSION_UUID_A,
        generation: 0,
        user: DEMO_CUSTOMER_A,
      },
      false
    );
    const refreshCountBeforePost = refreshCount;
    await assert.rejects(
      () =>
        apiRequest('/wallets/me/topups', {
          method: 'POST',
          body: { amount: '150000.00' },
          idempotencyKey: 'idem-concurrent-stampede-001',
        }),
      (err) => err instanceof ApiError && err.code === 'TOKEN_EXPIRED'
    );
    assert.equal(topupAttempts.length, 1);
    assert.equal(topupAttempts[0].auth, 'Bearer expired_token_gen_0');
    assert.equal(topupAttempts[0].idem, 'idem-concurrent-stampede-001');
    assert.equal(topupAttempts[0].csrf, '1');
    assert.equal(topupAttempts[0].xrw, undefined);
    assert.equal(refreshCount, refreshCountBeforePost);
    assert.equal(getAccessToken(), 'expired_token_gen_0');
    assert.equal(getSnapshot().status, 'authenticated');
    assert.equal(readStoredMeta(storage)?.logged_out, false);

    // NOTE (coverage delta, product unchanged per scope): the deleted manager
    // exposed refreshAccessToken({ failedToken }) so a delayed 401 carrying an
    // older sentToken could reuse the already-rotated token. lib/session's
    // refreshSession() has no failedToken parameter and apiClient only checks
    // sessionId/epoch, so that delayed-reuse assertion cannot be preserved
    // without changing product code; flagged in the Phase 5C-A report.
  } finally {
    clearSession(false);
    resetStorage();
    resetPlatformApi();
    globalThis.fetch = originalFetch;
  }
});

test('REGRESSION #1: in-flight requests from Session A never refresh/retry with Session B and never wipe Session B', async () => {
  beginTest();
  const originalFetch = globalThis.fetch;
  const storage = globalThis.localStorage;
  let resolveStaleExpired;
  let resolveStaleRevoked;
  let refreshCount = 0;
  const retryAttemptsWithSessionB = [];

  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/auth/login')) {
      const email = JSON.parse(options.body).email;
      const isB = email === DEMO_STAFF_B.email;
      return jsonResponse({
        data: {
          access_token: isB ? 'token_session_B_gen_0' : 'token_session_A_gen_0',
          session_id: isB ? SESSION_UUID_B : SESSION_UUID_A,
          generation: 0,
          user: isB ? DEMO_STAFF_B : DEMO_CUSTOMER_A,
        },
      });
    }
    if (target.endsWith('/auth/logout')) {
      return jsonResponse({ data: { logged_out: true } });
    }
    if (target.endsWith('/auth/refresh')) {
      refreshCount += 1;
      return jsonResponse({
        data: {
          access_token: 'token_session_B_gen_1',
          session_id: SESSION_UUID_B,
          generation: 1,
          user: DEMO_STAFF_B,
        },
      });
    }
    if (target.endsWith('/users/me')) {
      const auth = options.headers.Authorization || '';
      return jsonResponse({ data: auth.includes('token_session_B') ? DEMO_STAFF_B : DEMO_CUSTOMER_A });
    }

    if (!target.endsWith('/users/me') && options.headers.Authorization?.includes('token_session_B')) {
      retryAttemptsWithSessionB.push(target);
    }

    if (target.endsWith('/session-a-expired-mutation')) {
      return new Promise((resolve) => {
        resolveStaleExpired = () =>
          resolve(
            jsonResponse(
              { error: { code: 'TOKEN_EXPIRED', message: 'Token của phiên A đã hết hạn.' } },
              401
            )
          );
      });
    }
    if (target.endsWith('/session-a-revoked-query')) {
      return new Promise((resolve) => {
        resolveStaleRevoked = () =>
          resolve(
            jsonResponse(
              { error: { code: 'SESSION_REVOKED', message: 'Phiên A đã bị thu hồi.' } },
              401
            )
          );
      });
    }
    throw new Error(`Unexpected URL: ${target}`);
  };

  try {
    await api.login({ email: DEMO_CUSTOMER_A.email, password: 'EVRide-Demo-Only-2026!' });
    const reqExpiredA = apiRequest('/session-a-expired-mutation', {
      method: 'POST',
      body: { amount: '150000.00' },
      idempotencyKey: 'idem-session-a-only-0001',
    });
    const reqRevokedA = apiRequest('/session-a-revoked-query');
    await delay(5);

    // Switch to Session B while both Session A responses are still in flight.
    await api.logout();
    await api.login({ email: DEMO_STAFF_B.email, password: 'EVRide-Demo-Only-2026!' });
    assert.equal(getAccessToken(), 'token_session_B_gen_0');
    assert.equal(getSnapshot().sessionId, SESSION_UUID_B);

    resolveStaleExpired();
    resolveStaleRevoked();

    await assert.rejects(
      () => reqExpiredA,
      (err) => err instanceof ApiError && err.code === 'TOKEN_EXPIRED'
    );
    await assert.rejects(
      () => reqRevokedA,
      (err) => err instanceof ApiError && err.code === 'SESSION_REVOKED'
    );

    assert.equal(refreshCount, 0);
    assert.deepEqual(retryAttemptsWithSessionB, []);
    assert.equal(getSnapshot().status, 'authenticated');
    assert.equal(getAccessToken(), 'token_session_B_gen_0');
    assert.equal(getSnapshot().user.id, DEMO_STAFF_B.id);
    assert.equal(readStoredMeta(storage)?.session_id, SESSION_UUID_B);
  } finally {
    clearSession(false);
    resetStorage();
    resetPlatformApi();
    globalThis.fetch = originalFetch;
  }
});

test('REGRESSION #2: changePassword on expired token is never blind-retried (no refresh, non-terminal session retained) and late changePassword from Session A never logs out Session B', async () => {
  beginTest();
  const originalFetch = globalThis.fetch;
  const storage = globalThis.localStorage;

  let sessionResetCount = 0;
  const unregisterResetHook = onSessionReset(() => {
    sessionResetCount += 1;
  });

  // Part A: Token expired right before changePassword (POST) -> never
  // blind-retried: no refresh, exactly one attempt, and the session survives
  // (TOKEN_EXPIRED is non-terminal; only TERMINAL_AUTH_ERROR_CODES clear it).
  let refreshedOnce = false;
  let changePasswordAttempts = 0;
  const logoutSids = [];

  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/auth/login')) {
      return jsonResponse({
        data: {
          access_token: 'expired_pwd_jwt_gen_0',
          session_id: SESSION_UUID_A,
          generation: 0,
          user: DEMO_CUSTOMER_A,
        },
      });
    }
    if (target.endsWith('/users/me')) {
      return jsonResponse({ data: DEMO_CUSTOMER_A });
    }
    if (target.endsWith('/auth/refresh')) {
      refreshedOnce = true;
      return jsonResponse({
        data: {
          access_token: 'fresh_pwd_jwt_gen_1',
          session_id: SESSION_UUID_A,
          generation: 1,
          user: DEMO_CUSTOMER_A,
        },
      });
    }
    if (target.endsWith('/users/me/change-password')) {
      changePasswordAttempts += 1;
      assert.equal(options.headers.Authorization, 'Bearer expired_pwd_jwt_gen_0');
      assert.equal(JSON.parse(options.body).new_password, '  NewPassword456!  ');
      return jsonResponse(
        { error: { code: 'TOKEN_EXPIRED', message: 'Expired' } },
        401
      );
    }
    if (target.endsWith('/auth/logout')) {
      logoutSids.push(options.headers['X-Session-ID']);
      return jsonResponse({ data: { logged_out: true } });
    }
    throw new Error(`Unexpected URL: ${target}`);
  };

  try {
    await api.login({ email: DEMO_CUSTOMER_A.email, password: 'OldPassword123!' });
    await assert.rejects(
      () =>
        api.changePassword({
          current_password: 'OldPassword123!',
          new_password: '  NewPassword456!  ',
        }),
      // lib/api throws transport's ApiError class, distinct from integrations'.
      (err) =>
        (err instanceof ApiError || err instanceof LibApiError) && err.code === 'TOKEN_EXPIRED'
    );

    assert.equal(refreshedOnce, false);
    assert.equal(changePasswordAttempts, 1);
    assert.deepEqual(logoutSids, []);
    assert.equal(getSnapshot().status, 'authenticated');
    assert.equal(getAccessToken(), 'expired_pwd_jwt_gen_0');

    // Part B: Slow changePassword from Session A resolves AFTER user switched to Session B.
    let resolveSlowPwdChange;
    logoutSids.length = 0;

    globalThis.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target.endsWith('/auth/login')) {
        const email = JSON.parse(options.body).email;
        const isB = email === DEMO_STAFF_B.email;
        return jsonResponse({
          data: {
            access_token: isB ? 'staff_B_jwt' : 'customer_A_jwt',
            session_id: isB ? SESSION_UUID_B : SESSION_UUID_A,
            generation: 0,
            user: isB ? DEMO_STAFF_B : DEMO_CUSTOMER_A,
          },
        });
      }
      if (target.endsWith('/users/me')) {
        const auth = options.headers.Authorization || '';
        return jsonResponse({ data: auth.includes('staff_B_jwt') ? DEMO_STAFF_B : DEMO_CUSTOMER_A });
      }
      if (target.endsWith('/users/me/change-password')) {
        return new Promise((resolve) => {
          resolveSlowPwdChange = () =>
            resolve(jsonResponse({ data: { changed: true, reauthenticate: true } }));
        });
      }
      if (target.endsWith('/auth/logout')) {
        logoutSids.push(options.headers['X-Session-ID']);
        return jsonResponse({ data: { logged_out: true } });
      }
      throw new Error(`Unexpected URL: ${target}`);
    };

    await api.login({ email: DEMO_CUSTOMER_A.email, password: '  NewPassword456!  ' });
    const slowPwdPromise = api.changePassword({
      current_password: '  NewPassword456!  ',
      new_password: 'AnotherPassword789!',
    });
    await delay(5);

    // Switch to Account B while Account A's changePassword response is still in transit.
    await api.logout();
    await api.login({ email: DEMO_STAFF_B.email, password: 'EVRide-Demo-Only-2026!' });
    await delay(5);
    const resetsBeforeLatePwd = sessionResetCount;

    resolveSlowPwdChange();
    await slowPwdPromise;
    await delay(5);

    assert.equal(getSnapshot().status, 'authenticated');
    assert.equal(getSnapshot().user.id, DEMO_STAFF_B.id);
    assert.equal(getAccessToken(), 'staff_B_jwt');
    assert.equal(readStoredMeta(storage)?.session_id, SESSION_UUID_B);
    assert.equal(sessionResetCount, resetsBeforeLatePwd);
    assert.equal(logoutSids.includes(SESSION_UUID_B), false);
  } finally {
    unregisterResetHook();
    clearSession(false);
    resetStorage();
    resetPlatformApi();
    globalThis.fetch = originalFetch;
  }
});

test('REGRESSION #3: transient refresh errors keep the session (lib/session rethrows without clearing); terminal REFRESH_REUSED also wipes session', async () => {
  beginTest();
  const originalFetch = globalThis.fetch;
  const storage = globalThis.localStorage;
  let refreshMode = 'NETWORK_ERROR';
  let sessionResetCount = 0;
  const unregisterResetHook = onSessionReset(() => {
    sessionResetCount += 1;
  });

  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/auth/refresh')) {
      if (refreshMode === 'NETWORK_ERROR') {
        throw new TypeError('Failed to fetch');
      }
      if (refreshMode === 'SERVER_503') {
        return jsonResponse(
          { error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'DB tạm thời bận.' } },
          503
        );
      }
      if (refreshMode === 'OK') {
        return jsonResponse({
          data: {
            access_token: 'recovered_jwt_gen_1',
            session_id: SESSION_UUID_A,
            generation: 1,
            user: DEMO_CUSTOMER_A,
          },
        });
      }
      if (refreshMode === 'REFRESH_REUSED') {
        return jsonResponse(
          { error: { code: 'REFRESH_REUSED', message: 'Phát hiện reuse; phiên đã thu hồi.' } },
          401
        );
      }
    }

    if (target.endsWith('/wallets/me')) {
      if (refreshMode === 'REFRESH_REUSED') {
        return jsonResponse(
          { error: { code: 'TOKEN_EXPIRED', message: 'Access token đã hết hạn.' } },
          401
        );
      }
      if (options.headers.Authorization === 'Bearer recovered_jwt_gen_1') {
        return jsonResponse({ data: { id: '5', balance: '250000.00', status: 'ACTIVE' } });
      }
      return jsonResponse(
        { error: { code: 'TOKEN_EXPIRED', message: 'Access token đã hết hạn.' } },
        401
      );
    }
    throw new Error(`Unexpected URL: ${target}`);
  };

  const resetExpired = () => {
    clearSession(false);
    applyGrant(
      {
        access_token: 'expired_jwt_0',
        session_id: SESSION_UUID_A,
        generation: 0,
        user: DEMO_CUSTOMER_A,
      },
      false
    );
  };

  try {
    // Aligned to lib/session.refreshSession(): its catch rethrows transient
    // failures without clearing, so token/meta survive for a later retry;
    // only TERMINAL_AUTH_ERROR_CODES (src/lib/transport.js) clear the
    // session. This supersedes the Phase 5C-A fail-closed-on-any-error
    // alignment for transient errors.
    //
    // NOTE: lib/transport rawRequest() applies no timeoutMs to internal
    // refresh requests (timeout coverage for public apiRequest lives in
    // apiClient.test.mjs), so the old TIMEOUT refresh scenario has no lib
    // equivalent; NETWORK_ERROR + 503 cover transient retained-session cases.

    // 1. NETWORK_ERROR during refresh -> session kept for a later retry.
    resetExpired();
    refreshMode = 'NETWORK_ERROR';
    let resetsBefore = sessionResetCount;
    await assert.rejects(
      () => apiRequest('/wallets/me'),
      (err) => err instanceof ApiError && err.code === 'NETWORK_ERROR'
    );
    assert.equal(sessionResetCount, resetsBefore);
    assert.equal(getSnapshot().status, 'authenticated');
    assert.equal(getAccessToken(), 'expired_jwt_0');
    assert.equal(readStoredMeta(storage)?.logged_out, false);
    assert.equal(readStoredMeta(storage)?.session_id, SESSION_UUID_A);

    // 2. 503 DEPENDENCY_UNAVAILABLE during refresh -> session kept.
    resetExpired();
    refreshMode = 'SERVER_503';
    resetsBefore = sessionResetCount;
    await assert.rejects(
      () => apiRequest('/wallets/me'),
      (err) => err instanceof ApiError && err.status === 503
    );
    assert.equal(sessionResetCount, resetsBefore);
    assert.equal(getSnapshot().status, 'authenticated');
    assert.equal(getAccessToken(), 'expired_jwt_0');
    assert.equal(readStoredMeta(storage)?.logged_out, false);

    // 3. Network recovers -> a fresh session refreshes and succeeds seamlessly.
    resetExpired();
    refreshMode = 'OK';
    const walletRes = await apiRequest('/wallets/me');
    assert.equal(walletRes.data.balance, '250000.00');
    assert.equal(getAccessToken(), 'recovered_jwt_gen_1');
    assert.equal(getSnapshot().status, 'authenticated');

    // 4. Terminal 401 REFRESH_REUSED -> session cleared.
    refreshMode = 'REFRESH_REUSED';
    resetsBefore = sessionResetCount;
    await assert.rejects(
      () => apiRequest('/wallets/me'),
      (err) => err instanceof ApiError && err.code === 'REFRESH_REUSED'
    );
    assert.ok(sessionResetCount > resetsBefore);
    assert.equal(getSnapshot().status, 'anonymous');
    assert.equal(getAccessToken(), null);
    assert.equal(readStoredMeta(storage)?.logged_out, true);
  } finally {
    unregisterResetHook();
    clearSession(false);
    resetStorage();
    resetPlatformApi();
    globalThis.fetch = originalFetch;
  }
});

test('REGRESSION #4: async BroadcastChannel shares login/refresh across tabs, aborts refresh on logout during lock wait, and ignores delayed messages from older sessions', async () => {
  beginTest();
  const originalFetch = globalThis.fetch;
  const storage = globalThis.localStorage;
  const { peer, received } = broadcastHub.createPeer();
  let networkRefreshCount = 0;

  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/auth/login')) {
      const email = JSON.parse(options.body).email;
      const isB = email === DEMO_STAFF_B.email;
      return jsonResponse({
        data: {
          access_token: isB ? 'session_B_gen_0' : 'session_A_gen_0',
          session_id: isB ? SESSION_UUID_B : SESSION_UUID_A,
          generation: 0,
          user: isB ? DEMO_STAFF_B : DEMO_CUSTOMER_A,
        },
      });
    }
    if (target.endsWith('/users/me')) {
      const auth = options.headers.Authorization || '';
      return jsonResponse({ data: auth.includes('session_B') ? DEMO_STAFF_B : DEMO_CUSTOMER_A });
    }
    if (target.endsWith('/auth/refresh')) {
      networkRefreshCount += 1;
      await delay(8);
      return jsonResponse({
        data: {
          access_token: `session_A_gen_${networkRefreshCount}`,
          session_id: SESSION_UUID_A,
          generation: networkRefreshCount,
          user: DEMO_CUSTOMER_A,
        },
      });
    }
    if (target.endsWith('/auth/logout')) {
      return jsonResponse({ data: { logged_out: true } });
    }
    throw new Error(`Unexpected URL: ${target}`);
  };

  try {
    // 1. Login broadcasts asynchronously to the peer tab.
    await api.login({ email: DEMO_CUSTOMER_A.email, password: 'EVRide-Demo-Only-2026!' });
    assert.equal(received.length, 0, 'Async BroadcastChannel must not deliver synchronously');
    await delay(10);
    assert.ok(
      received.some(
        (message) =>
          message.type === 'session' &&
          message.grant?.access_token === 'session_A_gen_0' &&
          message.grant?.session_id === SESSION_UUID_A
      ),
      'Login grant must be broadcast to peer tabs'
    );
    const epochA = readStoredMeta(storage).epoch;

    // 2. Concurrent refreshes collapse to one network refresh.
    const [grantA, grantB] = await Promise.all([
      refreshSession(),
      refreshSession(),
    ]);
    await delay(10);
    assert.equal(networkRefreshCount, 1);
    assert.equal(grantA.access_token, 'session_A_gen_1');
    assert.equal(grantB.access_token, 'session_A_gen_1');
    assert.equal(getAccessToken(), 'session_A_gen_1');

    // 3. Incoming same-account grant from a peer tab is adopted when anonymous.
    clearSession(false);
    assert.equal(getSnapshot().status, 'anonymous');
    peer.postMessage({
      type: 'session',
      tabId: 'peer-tab',
      epoch: epochA,
      grant: {
        access_token: 'peer_token_gen_2',
        session_id: SESSION_UUID_A,
        generation: 2,
        user: DEMO_CUSTOMER_A,
      },
    });
    await delay(10);
    assert.equal(getAccessToken(), 'peer_token_gen_2');
    assert.equal(getSnapshot().status, 'authenticated');
    assert.equal(getSnapshot().user.id, DEMO_CUSTOMER_A.id);

    // 4. Logout while a refresh is waiting on the Web Lock aborts without POST.
    //    getAccessToken() observes logged_out from storage even before the
    //    async BroadcastChannel logout message arrives.
    const epochBeforeLogout = readStoredMeta(storage).epoch;
    let releaseHold;
    const holdLock = navigator.locks.request(
      'evride-auth',
      () => new Promise((resolve) => {
        releaseHold = resolve;
      })
    );
    await delay(0);
    const refreshing = refreshSession();
    await delay(0);
    storage.setItem(
      SESSION_KEY,
      JSON.stringify({ ...readStoredMeta(storage), logged_out: true })
    );
    assert.equal(
      getAccessToken(),
      null,
      'getAccessToken must see logged_out in storage before async broadcast arrives'
    );
    peer.postMessage({
      type: 'logout',
      tabId: 'peer-logout-tab',
      epoch: epochBeforeLogout,
      userId: DEMO_CUSTOMER_A.id,
    });
    await delay(10);
    assert.equal(getSnapshot().status, 'anonymous');
    releaseHold();
    await holdLock;
    await assert.rejects(
      () => refreshing,
      (err) => err?.status === 401 && err.code === 'SESSION_INVALID'
    );
    assert.equal(networkRefreshCount, 1, 'Logout during lock wait must abort refresh without POST');
    assert.equal(getSnapshot().status, 'anonymous');
    assert.equal(getAccessToken(), null);

    // 5. Delayed stale Session A logout/session messages must not kill Session B.
    received.length = 0;
    applyGrant(
      {
        access_token: 'session_B_gen_0',
        session_id: SESSION_UUID_B,
        generation: 0,
        user: DEMO_STAFF_B,
      },
      true
    );
    await delay(10);
    assert.equal(getAccessToken(), 'session_B_gen_0');

    peer.postDelayedMessage(
      {
        type: 'logout',
        tabId: 'very-slow-tab',
        epoch: epochA,
        userId: DEMO_CUSTOMER_A.id,
      },
      25
    );
    peer.postDelayedMessage(
      {
        type: 'session',
        tabId: 'very-slow-tab',
        epoch: epochA,
        grant: {
          access_token: 'stale_session_A_token',
          session_id: SESSION_UUID_A,
          generation: 99,
          user: DEMO_CUSTOMER_A,
        },
      },
      35
    );
    await delay(60);

    assert.equal(getSnapshot().status, 'authenticated');
    assert.equal(getAccessToken(), 'session_B_gen_0');
    assert.equal(getSnapshot().user.id, DEMO_STAFF_B.id);
    assert.equal(readStoredMeta(storage)?.session_id, SESSION_UUID_B);
  } finally {
    peer.close();
    broadcastHub.cleanupTimers();
    clearSession(false);
    resetStorage();
    resetPlatformApi();
    globalThis.fetch = originalFetch;
  }
});

test('shared policy: apiClient clears session on second-attempt terminal, ignores aborted refresh retries, and restore never sends old identity', async () => {
  beginTest();
  const originalFetch = globalThis.fetch;

  // Part A: first attempt TOKEN_EXPIRED, refreshed retry returns terminal
  // SESSION_REVOKED -> session cleared, no second refresh.
  let refreshCount = 0;
  let walletAttempts = 0;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/auth/refresh')) {
      refreshCount += 1;
      return jsonResponse({
        data: {
          access_token: 'fresh_terminal_jwt',
          session_id: SESSION_UUID_A,
          user: DEMO_CUSTOMER_A,
        },
      });
    }
    if (target.endsWith('/auth/logout')) {
      return jsonResponse({ data: { logged_out: true } });
    }
    if (target.endsWith('/wallets/me')) {
      walletAttempts += 1;
      if (options.headers.Authorization === 'Bearer expired_terminal_jwt') {
        return jsonResponse(
          { error: { code: 'TOKEN_EXPIRED', message: 'Expired' } },
          401
        );
      }
      return jsonResponse(
        { error: { code: 'SESSION_REVOKED', message: 'Revoked' } },
        401
      );
    }
    throw new Error(`Unexpected URL: ${target}`);
  };

  try {
    applyGrant(
      {
        access_token: 'expired_terminal_jwt',
        session_id: SESSION_UUID_A,
        user: DEMO_CUSTOMER_A,
      },
      false
    );
    await assert.rejects(
      () => apiRequest('/wallets/me'),
      (err) => err instanceof ApiError && err.code === 'SESSION_REVOKED'
    );
    assert.equal(walletAttempts, 2);
    assert.equal(refreshCount, 1);
    assert.equal(getSnapshot().status, 'anonymous');
    assert.equal(getAccessToken(), null);
    assert.equal(readStoredMeta()?.logged_out, true);

    // Part B: caller abort during refresh -> no retry and session retained.
    let abortRefreshGate;
    const abortRefresh = new Promise((resolve) => {
      abortRefreshGate = resolve;
    });
    let abortRefreshCount = 0;
    let abortWalletAttempts = 0;
    globalThis.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target.endsWith('/auth/refresh')) {
        abortRefreshCount += 1;
        return abortRefresh;
      }
      if (target.endsWith('/wallets/me')) {
        abortWalletAttempts += 1;
        return jsonResponse(
          { error: { code: 'TOKEN_EXPIRED', message: 'Expired' } },
          401
        );
      }
      throw new Error(`Unexpected URL: ${target}`);
    };
    applyGrant(
      {
        access_token: 'expired_abort_jwt',
        session_id: SESSION_UUID_A,
        user: DEMO_CUSTOMER_A,
      },
      false
    );
    const controller = new AbortController();
    const pendingAbort = apiRequest('/wallets/me', { signal: controller.signal });
    const rejectedAbort = assert.rejects(
      () => pendingAbort,
      (err) => err?.name === 'AbortError' && err.code === 'REQUEST_ABORTED'
    );
    for (let i = 0; i < 50 && abortRefreshCount === 0; i += 1) await delay(1);
    assert.equal(abortRefreshCount, 1);
    controller.abort();
    abortRefreshGate(
      jsonResponse({
        data: {
          access_token: 'fresh_after_abort_jwt',
          session_id: SESSION_UUID_A,
          user: DEMO_CUSTOMER_A,
        },
      })
    );
    await rejectedAbort;
    assert.equal(abortWalletAttempts, 1);
    assert.equal(abortRefreshCount, 1);
    assert.equal(getSnapshot().status, 'authenticated');
    assert.equal(getAccessToken(), 'fresh_after_abort_jwt');

    // Part C: restore out of an old identity never sends the old token while
    // restoring; transport waits for the restore refresh, apiClient sends no
    // stale Authorization header.
    clearSession(false);
    resetStorage();
    const seen = [];
    let restoreRefreshCount = 0;
    let restoreRefreshGate;
    const restoreRefresh = new Promise((resolve) => {
      restoreRefreshGate = resolve;
    });
    globalThis.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target.endsWith('/auth/login')) {
        return jsonResponse({
          data: {
            access_token: 'old_identity_jwt',
            session_id: SESSION_UUID_A,
            user: DEMO_CUSTOMER_A,
          },
        });
      }
      if (target.endsWith('/users/me')) {
        seen.push({ kind: 'transport', auth: options.headers.Authorization });
        return jsonResponse({ data: DEMO_STAFF_B });
      }
      if (target.endsWith('/auth/refresh')) {
        restoreRefreshCount += 1;
        return restoreRefresh;
      }
      if (target.endsWith('/wallets/me')) {
        seen.push({ kind: 'apiClient', auth: options.headers.Authorization });
        return jsonResponse({ data: { id: '5', balance: '0.00' } });
      }
      throw new Error(`Unexpected URL: ${target}`);
    };
    await api.login({ email: DEMO_CUSTOMER_A.email, password: 'EVRide-Demo-Only-2026!' });
    seen.length = 0;
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ session_id: SESSION_UUID_B, epoch: 'epoch-B', logged_out: false })
    );
    const restoring = restoreSession();
    for (let i = 0; i < 50 && restoreRefreshCount === 0; i += 1) await delay(1);
    assert.equal(restoreRefreshCount, 1);
    const apiClientDuringRestore = apiRequest('/wallets/me');
    const transportDuringRestore = api.me();
    await delay(5);
    assert.equal(
      seen.some((item) => item.auth === 'Bearer old_identity_jwt'),
      false,
      'old identity token must not be sent while restoring'
    );
    assert.equal(
      seen.some((item) => item.kind === 'apiClient' && item.auth),
      false,
      'apiClient must not send an Authorization header while restoring'
    );
    restoreRefreshGate(
      jsonResponse({
        data: {
          access_token: 'restored_identity_jwt',
          session_id: SESSION_UUID_B,
          user: DEMO_STAFF_B,
        },
      })
    );
    await Promise.all([restoring, apiClientDuringRestore, transportDuringRestore]);
    assert.equal(seen.some((item) => item.auth === 'Bearer old_identity_jwt'), false);
    assert.ok(
      seen.some((item) => item.kind === 'transport' && item.auth === 'Bearer restored_identity_jwt'),
      'transport sends the restored identity after waiting for refresh'
    );
    assert.equal(getSnapshot().sessionId, SESSION_UUID_B);
    assert.equal(getAccessToken(), 'restored_identity_jwt');
  } finally {
    clearSession(false);
    resetStorage();
    resetPlatformApi();
    globalThis.fetch = originalFetch;
  }
});

test('SESSION_REVOKED and ACCOUNT_DISABLED on active session wipe state and broadcast logout without looping refresh', async () => {
  beginTest();
  const originalFetch = globalThis.fetch;
  const storage = globalThis.localStorage;
  const { peer, received } = broadcastHub.createPeer();
  let simulatedError = 'SESSION_REVOKED';
  let refreshCalled = false;

  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith('/auth/refresh')) {
      refreshCalled = true;
      throw new Error('Must not call /auth/refresh');
    }
    if (target.endsWith('/auth/logout')) {
      return jsonResponse({ data: { logged_out: true } });
    }
    if (simulatedError === 'SESSION_REVOKED') {
      return jsonResponse(
        { error: { code: 'SESSION_REVOKED', message: 'Phiên đã thu hồi.' } },
        401
      );
    }
    return jsonResponse(
      { error: { code: 'ACCOUNT_DISABLED', message: 'Tài khoản đã bị khóa.' } },
      403
    );
  };

  const activeGrant = {
    access_token: 'active_jwt',
    session_id: SESSION_UUID_A,
    generation: 0,
    user: DEMO_CUSTOMER_A,
  };

  try {
    applyGrant(activeGrant, false);
    await assert.rejects(
      () => apiRequest('/wallets/me'),
      (err) => err instanceof ApiError && err.code === 'SESSION_REVOKED'
    );
    await delay(10);
    assert.equal(refreshCalled, false);
    assert.equal(getSnapshot().status, 'anonymous');
    assert.equal(getAccessToken(), null);
    assert.equal(readStoredMeta(storage)?.logged_out, true);
    assert.ok(
      received.some(
        (message) =>
          message.type === 'logout' &&
          message.userId === DEMO_CUSTOMER_A.id &&
          message.epoch
      ),
      'SESSION_REVOKED must broadcast logout to peer tabs'
    );

    received.length = 0;
    simulatedError = 'ACCOUNT_DISABLED';
    applyGrant(activeGrant, false);
    await assert.rejects(
      () => apiRequest('/wallets/me'),
      (err) => err instanceof ApiError && err.code === 'ACCOUNT_DISABLED'
    );
    await delay(10);
    assert.equal(refreshCalled, false);
    assert.equal(getSnapshot().status, 'anonymous');
    assert.equal(getAccessToken(), null);
    assert.ok(
      received.some(
        (message) => message.type === 'logout' && message.userId === DEMO_CUSTOMER_A.id
      ),
      'ACCOUNT_DISABLED must broadcast logout to peer tabs'
    );
    // NOTE: authNotice (/thu hồi/i, /khóa/i) was a manager-only UI field and
    // has no lib/session snapshot equivalent; UI notices are covered in
    // src/lib/auth.test.jsx + RoleGuard.test.jsx.
  } finally {
    peer.close();
    broadcastHub.cleanupTimers();
    clearSession(false);
    resetStorage();
    resetPlatformApi();
    globalThis.fetch = originalFetch;
  }
});

// REMOVED (written justification): 'route guards and post-login role redirects
// block unauthorized routes and open redirects'. evaluateRouteAccess() and
// resolvePostLoginPath() lived in the deleted integrations/authSession.js and
// were replaced by the lib/RoleGuard component + LoginPage/AuthModal redirect
// logic (no pure exports remain). Equivalent G3 coverage lives in
// src/lib/RoleGuard.test.jsx (guard policies + returnTo /app) and
// src/features/landing/AuthModal.test.jsx (returnTo /app, malicious '//'
// targets fail closed), exercised by the src-only vitest suite.
