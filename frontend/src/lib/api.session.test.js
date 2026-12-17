// @vitest-environment jsdom
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, applyUser, getSnapshot } from './api.js';
import { createDeferred, installTransport, jsonResponse, makeGrant, makeUser, resetWebStorage } from './test-utils.js';

// Same-name fake BroadcastChannel bus: instances deliver synchronously to
// every other instance, standing in for a peer tab. The api module keeps a
// singleton channel; `peer` below is the other tab.
class FakeBroadcastChannel {
  static instances = [];

  static peers = new Map();

  constructor(name) {
    this.name = name;
    this.onmessage = null;
    FakeBroadcastChannel.instances.push(this);
    if (!FakeBroadcastChannel.peers.has(name)) FakeBroadcastChannel.peers.set(name, new Set());
    FakeBroadcastChannel.peers.get(name).add(this);
  }

  postMessage(data) {
    FakeBroadcastChannel.peers.get(this.name)?.forEach((peer) => {
      if (peer !== this && peer.onmessage) peer.onmessage({ data });
    });
  }

  close() {
    FakeBroadcastChannel.peers.get(this.name)?.delete(this);
  }
}

const USER_A = makeUser({ id: '1', name: 'An', email: 'a@b.c', role: 'CUSTOMER' });
const USER_B = makeUser({ id: '2', name: 'Bình', email: 'b@b.c', role: 'CUSTOMER' });
const GRANT_A = makeGrant(USER_A, { accessToken: 'tokA', sessionId: 'sA' });
const GRANT_B = makeGrant(USER_B, { accessToken: 'tokB', sessionId: 'sB' });
const SESSION_KEY = 'evride.session';
const IDEM_PREFIX = 'evride:idem:';

let calls = [];
const peerReceived = [];
let peer = null;
let restoreTransport;
let nextLoginGrant = GRANT_A;
let refreshGate = null;
let deferredMe = null;
let deferredTopup = null;
let logoutGate = null;
let topupStatus = 500;

function handler(url, init) {
  if (url.includes('/auth/login')) return jsonResponse(200, { data: nextLoginGrant });
  if (url.includes('/auth/logout')) {
    if (logoutGate) {
      const gate = logoutGate;
      logoutGate = null;
      return gate.promise;
    }
    return jsonResponse(200, { data: null });
  }
  if (url.includes('/auth/refresh')) {
    if (refreshGate) {
      const gate = refreshGate;
      refreshGate = null;
      return gate;
    }
    return jsonResponse(200, { data: GRANT_A });
  }
  if (url.includes('/users/me')) {
    if (deferredMe) {
      const gate = deferredMe;
      deferredMe = null;
      return gate;
    }
    const auth = init?.headers?.Authorization || '';
    return jsonResponse(200, { data: auth.includes('tokB') ? USER_B : USER_A });
  }
  if (url.includes('/wallets/me/topups')) {
    if (deferredTopup) {
      const gate = deferredTopup;
      deferredTopup = null;
      return gate.promise;
    }
    return topupStatus === 200
      ? jsonResponse(200, { data: { id: 'top1' } })
      : jsonResponse(500, { error: { code: 'SERVER_ERROR', message: 'boom' } });
  }
  return jsonResponse(200, { data: null });
}

async function loginAs(grant) {
  nextLoginGrant = grant;
  await api.login({ email: grant.user.email, password: 'secret' });
}

function intentKeys() {
  return Object.keys(sessionStorage).filter((key) => key.startsWith(IDEM_PREFIX));
}

function refreshCalls() {
  return calls.filter((call) => call.url.includes('/auth/refresh'));
}

beforeAll(() => {
  Object.defineProperty(globalThis, 'BroadcastChannel', {
    configurable: true,
    writable: true,
    value: FakeBroadcastChannel,
  });
  peer = new FakeBroadcastChannel('evride-auth');
  peer.onmessage = ({ data }) => peerReceived.push(data);
  const transport = installTransport(handler);
  restoreTransport = transport.restore;
  calls = transport.calls;
});

beforeEach(async () => {
  refreshGate = null;
  deferredMe = null;
  deferredTopup = null;
  logoutGate = null;
  topupStatus = 500;
  nextLoginGrant = GRANT_A;
  await api.logout().catch(() => {});
  peerReceived.length = 0;
  resetWebStorage();
  calls.length = 0;
});

afterAll(() => {
  restoreTransport();
  delete globalThis.BroadcastChannel;
});

describe('channel join and null logout', () => {
  it('joins the BroadcastChannel before the restore refresh completes', async () => {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ session_id: 's1', epoch: 'e1' }));
    let resolveRefresh;
    refreshGate = new Promise((resolve) => {
      resolveRefresh = () => resolve(jsonResponse(200, { data: GRANT_A }));
    });
    const instancesBefore = FakeBroadcastChannel.instances.length;

    const restoring = api.restore();

    // The api channel exists while the refresh is still pending, so a peer
    // rotation broadcast raised during the lock wait cannot be missed.
    expect(FakeBroadcastChannel.instances.length).toBeGreaterThan(instancesBefore);
    resolveRefresh();
    await restoring;
    expect(getSnapshot().status).toBe('authenticated');
    expect(getSnapshot().user).toEqual(USER_A);
  });

  it('never broadcasts a logout when the tab never held a grant, but a real logout does', async () => {
    refreshGate = Promise.resolve(jsonResponse(401, { error: { code: 'REFRESH_INVALID', message: 'no' } }));
    localStorage.setItem(SESSION_KEY, JSON.stringify({ session_id: 'sX', epoch: 'eX' }));

    await expect(api.refresh()).rejects.toMatchObject({ status: 401 });
    expect(peerReceived.filter((data) => data.type === 'logout')).toEqual([]);

    await loginAs(GRANT_A);
    peerReceived.length = 0;
    await api.logout();
    expect(peerReceived).toContainEqual(expect.objectContaining({ type: 'logout', userId: '1' }));
  });

  it('rejects peer logout messages carrying neither userId nor epoch', async () => {
    await loginAs(GRANT_A);

    peer.postMessage({ type: 'logout', tabId: 'peer-tab', userId: null, epoch: null });
    expect(getSnapshot().status).toBe('authenticated');
    expect(getSnapshot().user).toEqual(USER_A);

    peer.postMessage({ type: 'logout', tabId: 'peer-tab', userId: '1', epoch: getSnapshot().epoch });
    expect(getSnapshot().status).toBe('anonymous');
    expect(getSnapshot().user).toBeNull();
  });
});

describe('broadcast session adoption', () => {
  it('rejects a user-less grant while signed in and accepts a same-user grant (control)', async () => {
    await loginAs(GRANT_A);
    calls.length = 0;

    peer.postMessage({
      type: 'session',
      tabId: 'peer-tab',
      epoch: getSnapshot().epoch,
      grant: { access_token: 'tokX', session_id: 'sX' },
    });
    expect(getSnapshot().user).toEqual(USER_A);
    await api.me();
    expect(calls.at(-1).init.headers.Authorization).toBe('Bearer tokA');

    // Control: a user-carrying grant for the same account is still adopted.
    peer.postMessage({
      type: 'session',
      tabId: 'peer-tab',
      epoch: getSnapshot().epoch,
      grant: { access_token: 'tokA2', session_id: 'sA2', user: USER_A },
    });
    await api.me();
    expect(calls.at(-1).init.headers.Authorization).toBe('Bearer tokA2');
    expect(getSnapshot().user).toEqual(USER_A);

    // Control: a user-carrying grant for a different account stays rejected.
    peer.postMessage({
      type: 'session',
      tabId: 'peer-tab',
      epoch: getSnapshot().epoch,
      grant: GRANT_B,
    });
    await api.me();
    expect(calls.at(-1).init.headers.Authorization).toBe('Bearer tokA2');
    expect(getSnapshot().user).toEqual(USER_A);
  });
});

describe('post-await writeback', () => {
  it('syncUser discards a stale /users/me response after the identity switched', async () => {
    let resolveMe;
    deferredMe = new Promise((resolve) => {
      resolveMe = () => resolve(jsonResponse(200, { data: USER_A }));
    });

    nextLoginGrant = GRANT_A;
    const loggingIn = api.login({ email: USER_A.email, password: 'secret' });
    await vi.waitFor(() => {
      expect(calls.some((call) => call.url.includes('/users/me'))).toBe(true);
    });

    // Logout, then sign in as B, all while A's /users/me is still in flight.
    await api.logout();
    nextLoginGrant = GRANT_B;
    await api.login({ email: USER_B.email, password: 'secret' });
    expect(getSnapshot().user).toEqual(USER_B);

    resolveMe();
    await loggingIn;
    expect(getSnapshot().user).toEqual(USER_B);
    expect(getSnapshot().sessionId).toBe('sB');
  });

  it('applyUser rejects a different id but accepts a same-id profile update', async () => {
    await loginAs(GRANT_A);

    applyUser({ id: '2', name: 'Kẻ khác', role: 'CUSTOMER' });
    expect(getSnapshot().user).toEqual(USER_A);

    applyUser({ id: '1', name: 'An Mới', email: 'a@b.c', role: 'CUSTOMER' });
    expect(getSnapshot().user).toEqual({ id: '1', name: 'An Mới', email: 'a@b.c', role: 'CUSTOMER' });
  });
});

describe('idempotency intents across identity change', () => {
  it('clears intents when applyGrant switches to a different user', async () => {
    await loginAs(GRANT_A);
    calls.length = 0;
    await expect(api.topUpWallet({ amount: '10.00' }, { scope: 'topup:session-test' }))
      .rejects.toMatchObject({ status: 500 });
    const keyA = calls.at(-1).init.headers['Idempotency-Key'];
    expect(intentKeys()).toHaveLength(1);

    await loginAs(GRANT_B);
    expect(intentKeys()).toEqual([]);

    await expect(api.topUpWallet({ amount: '10.00' }, { scope: 'topup:session-test' }))
      .rejects.toMatchObject({ status: 500 });
    expect(calls.at(-1).init.headers['Idempotency-Key']).not.toBe(keyA);
  });

  it('a late success for the previous account does not clear the new account fresh intent', async () => {
    await loginAs(GRANT_A);
    const gateA = createDeferred();
    deferredTopup = gateA;
    const lateTopupA = api.topUpWallet({ amount: '10.00' }, { scope: 'topup:race-test' });
    // Let A topup reach the deferred transport before switching accounts.
    for (let i = 0; i < 10 && deferredTopup; i += 1) await Promise.resolve();

    await loginAs(GRANT_B);
    await expect(api.topUpWallet({ amount: '10.00' }, { scope: 'topup:race-test' }))
      .rejects.toMatchObject({ status: 500 });
    const keyB = calls.at(-1).init.headers['Idempotency-Key'];
    expect(intentKeys()).toHaveLength(1);

    gateA.resolve(jsonResponse(200, { data: { id: 'topA' } }));
    await expect(lateTopupA).resolves.toEqual({ id: 'topA' });

    // B retry must reuse B key: A success must not have deleted B intent.
    expect(intentKeys()).toHaveLength(1);
    await expect(api.topUpWallet({ amount: '10.00' }, { scope: 'topup:race-test' }))
      .rejects.toMatchObject({ status: 500 });
    expect(calls.at(-1).init.headers['Idempotency-Key']).toBe(keyB);
  });

  it('clears intents on the restore logged_out branch', async () => {
    await loginAs(GRANT_A);
    await expect(api.topUpWallet({ amount: '10.00' }, { scope: 'topup:restore-test' }))
      .rejects.toMatchObject({ status: 500 });
    expect(intentKeys()).toHaveLength(1);

    localStorage.setItem(SESSION_KEY, JSON.stringify({ logged_out: true }));
    await api.restore();

    expect(intentKeys()).toEqual([]);
    expect(getSnapshot().status).toBe('anonymous');
  });

  it.each([GRANT_A, GRANT_B])('restores only pending intents belonging to $user.id', async (grant) => {
    await loginAs(GRANT_A);
    const submit = (client) => client.topUpWallet({ amount: '10.00' }, { scope: 'topup:reload' });
    await expect(submit(api)).rejects.toMatchObject({ status: 500 });
    const original = calls.at(-1).init.headers['Idempotency-Key'];
    expect(intentKeys()).toHaveLength(1);

    // Simulate a reload with persistent storage and a fresh module graph.
    localStorage.setItem(SESSION_KEY, JSON.stringify({ session_id: grant.session_id, epoch: getSnapshot().epoch }));
    vi.stubGlobal('BroadcastChannel', undefined);
    vi.resetModules();
    const fresh = await import('./api.js');
    const { installTransport: install } = await import('./test-utils.js');
    const transport = install((url, init) => url.includes('/auth/refresh')
      ? jsonResponse(200, { data: grant })
      : handler(url, init));
    try {
      await fresh.api.restore();
      expect(fresh.getSnapshot().user).toEqual(grant.user);
      expect(intentKeys()).toHaveLength(grant === GRANT_A ? 1 : 0);
      await expect(submit(fresh.api)).rejects.toMatchObject({ status: 500 });
      expect(transport.calls.at(-1).init.headers['Idempotency-Key'] === original).toBe(grant === GRANT_A);
    } finally {
      transport.restore();
      vi.unstubAllGlobals();
    }
  });
});

describe('logout identity guard', () => {
  it('a delayed logout does not clear a newer grant', async () => {
    await loginAs(GRANT_A);
    const gate = createDeferred();
    logoutGate = gate;
    const pendingLogout = api.logout();
    await vi.waitFor(() => expect(calls.some((call) => call.url.includes('/auth/logout'))).toBe(true));

    await loginAs(GRANT_B);
    expect(getSnapshot().user).toEqual(USER_B);

    gate.resolve(jsonResponse(200, { data: null }));
    await pendingLogout;

    expect(getSnapshot().status).toBe('authenticated');
    expect(getSnapshot().user).toEqual(USER_B);
    expect(getSnapshot().sessionId).toBe('sB');
    await api.me();
    expect(calls.at(-1).init.headers.Authorization).toBe('Bearer tokB');
  });

  it('still logs out after a token refresh within the same session', async () => {
    await loginAs(GRANT_A);
    const gate = createDeferred();
    logoutGate = gate;
    const pendingLogout = api.logout();
    await vi.waitFor(() => expect(calls.some((call) => call.url.includes('/auth/logout'))).toBe(true));

    await api.refresh();
    gate.resolve(jsonResponse(200, { data: null }));
    await pendingLogout;

    expect(getSnapshot().status).toBe('anonymous');
  });
});

describe('refresh lock meta recheck', () => {
  it('keeps the live identity when restoring the same session again', async () => {
    await loginAs(GRANT_A);
    const before = getSnapshot();
    const restoring = api.restore();
    expect(getSnapshot()).toEqual({ ...before, status: 'restoring' });
    await restoring;
    expect(refreshCalls()).toHaveLength(1);
    expect(getSnapshot()).toEqual(before);
  });

  it.each(['REFRESH_REUSED', 'REFRESH_INVALID'])('ignores a late %s after signing into another account', async (code) => {
    await loginAs(GRANT_A);
    const gate = createDeferred();
    refreshGate = gate.promise;
    const refreshing = api.refresh();
    await vi.waitFor(() => expect(refreshCalls()).toHaveLength(1));
    await loginAs(GRANT_B);
    gate.resolve(jsonResponse(401, { error: { code, message: 'expired' } }));
    await expect(refreshing).rejects.toMatchObject({ code });
    expect(calls.some(({ url }) => url.endsWith('/auth/logout'))).toBe(false);
    expect(getSnapshot().user).toEqual(USER_B);
  });

  it('aborts without POSTing when meta was logged out while waiting', async () => {
    await loginAs(GRANT_A);
    calls.length = 0;
    localStorage.setItem(SESSION_KEY, JSON.stringify({ logged_out: true }));

    await expect(api.refresh()).rejects.toMatchObject({ code: 'SESSION_INVALID' });
    expect(refreshCalls()).toEqual([]);
    expect(getSnapshot().status).toBe('anonymous');
  });

  it('aborts without POSTing or wiping meta when the session changed in meta', async () => {
    await loginAs(GRANT_A);
    calls.length = 0;
    localStorage.setItem(SESSION_KEY, JSON.stringify({ session_id: 'sOther', epoch: 'eOther', logged_out: false }));

    await expect(api.refresh()).rejects.toMatchObject({ code: 'SESSION_INVALID' });
    expect(refreshCalls()).toEqual([]);
    expect(getSnapshot().status).toBe('anonymous');
    // The fresher peer session in meta is not ours to wipe.
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)).session_id).toBe('sOther');
  });
});
