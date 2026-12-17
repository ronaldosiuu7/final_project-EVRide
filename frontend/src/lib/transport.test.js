// @vitest-environment jsdom
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, captureIdentity, getSnapshot, isSameIdentity } from './api.js';
import { request } from './transport.js';
import { createDeferred, installTransport, makeGrant, makeUser, resetWebStorage } from './test-utils.js';

// Wave 0.5 locks for transport/session invariants (G4/G5). Session sync,
// refresh-lock and syncUser-discard behavior is already locked in
// api.session.test.js; idempotency reuse/rotation in api.test.js. This file
// covers the gaps: POST no-blind-retry, refresh-once for non-POST, header
// scope (CSRF/Bearer/X-Session-ID/credentials), fatal-session clearing,
// prototype-pollution stripping and numeric-id coercion.

const USER1 = makeUser({ id: '1', email: 'a@b.c' });
const USER2 = makeUser({ id: '2', email: 'b@b.c' });
let calls = [];
let restoreTransport;
let scenario = {};

function grant(token) { return makeGrant(USER1, { accessToken: token, sessionId: 's1' }); }
function err(status, code, message) { return { status, body: { error: { code, message } } }; }

const POLLUTED_BODY = '{"data":{"id":7,"truck_id":42,"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}},"prototype":{"polluted":"yes"},'
  + '"nested":{"__proto__":{"polluted":"yes"},"owner_id":9}},"meta":{}}';

function route(url, init) {
  if (url.includes('/auth/register')) {
    return { status: 200, body: { data: { id: '2', email: 'b@c.d' } } };
  }
  if (url.includes('/auth/login')) {
    if (scenario.loginFails) return err(401, 'UNAUTHENTICATED', 'bad credentials');
    return { status: 200, body: { data: scenario.loginGrant || grant('tok1') } };
  }
  if (url.includes('/auth/refresh')) {
    return { status: 200, body: { data: grant('tok2') } };
  }
  if (url.includes('/auth/logout')) {
    if (scenario.logoutGate) {
      const gate = scenario.logoutGate;
      scenario.logoutGate = null;
      return gate.promise;
    }
    return { status: 200, body: { data: null } };
  }
  if (url.includes('/users/me/change-password')) {
    return scenario.postTokenExpired
      ? err(401, 'TOKEN_EXPIRED', 'access token expired')
      : { status: 200, body: { data: { ok: true } } };
  }
  if (url.includes('/files/42/download')) {
    return new Response('file-bytes', {
      status: 200,
      headers: {
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment; filename="doc.png"',
      },
    });
  }
  if (url.includes('/rentals')) {
    return scenario.rentalFails
      ? err(500, 'SERVER_ERROR', 'boom')
      : { status: 200, body: { data: { id: 'r1' } } };
  }
  if (url.includes('/users/me') && init?.method === 'PATCH') {
    if (scenario.patchTokenExpiredOnce) {
      scenario.patchTokenExpiredOnce = false;
      return err(401, 'TOKEN_EXPIRED', 'access token expired');
    }
    return { status: 200, body: { data: { ...USER1, name: 'An Mới' } } };
  }
  if (url.includes('/users/me')) {
    if (scenario.meGate && init?.headers?.Authorization === 'Bearer tok1') {
      const gate = scenario.meGate;
      scenario.meGate = null;
      return gate.promise;
    }
    if (scenario.getMe === 'token-expired-once') {
      scenario.getMe = 'ok';
      return err(401, 'TOKEN_EXPIRED', 'access token expired');
    }
    if (scenario.getMe === 'fatal') {
      return err(scenario.fatalStatus, scenario.fatalCode, 'fatal');
    }
    if (scenario.getMe === 'polluted') {
      return new Response(POLLUTED_BODY, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (init?.headers?.Authorization === 'Bearer tokB') return { status: 200, body: { data: USER2 } };
    return { status: 200, body: { data: USER1 } };
  }
  if (url.includes('/stations')) {
    return { status: 200, body: { data: [], meta: { total: 0 } } };
  }
  return { status: 200, body: { data: null } };
}

function callsTo(path) {
  return calls.filter((call) => call.url.includes(path));
}

function idemKeys() {
  return Object.keys(sessionStorage).filter((key) => key.startsWith('evride:idem:'));
}

beforeEach(async () => {
  scenario = {};
  resetWebStorage();
  calls.length = 0;
  const transport = installTransport(route);
  restoreTransport = transport.restore;
  calls = transport.calls;
  await api.login({ email: 'a@b.c', password: 'secret-long' });
  calls.length = 0;
});

afterAll(() => restoreTransport());

describe('refresh-once retry policy', () => {
  it('POST with 401 TOKEN_EXPIRED is not blind-retried and does not refresh', async () => {
    scenario = { postTokenExpired: true };
    await expect(api.changePassword({ current_password: 'old-secret', new_password: 'new-secret-123' }))
      .rejects.toMatchObject({ status: 401, code: 'TOKEN_EXPIRED' });
    expect(callsTo('/users/me/change-password')).toHaveLength(1);
    expect(callsTo('/auth/refresh')).toHaveLength(0);
    expect(getSnapshot().status).toBe('authenticated');
  });

  it('GET with 401 TOKEN_EXPIRED refreshes once and retries exactly once', async () => {
    scenario = { getMe: 'token-expired-once' };
    const result = await api.me();
    expect(result.data).toEqual(USER1);
    expect(callsTo('/users/me')).toHaveLength(2);
    expect(callsTo('/auth/refresh')).toHaveLength(1);
    expect(callsTo('/users/me')[1].init.headers.Authorization).toBe('Bearer tok2');
  });

  it('PATCH with 401 TOKEN_EXPIRED refreshes once and retries exactly once', async () => {
    scenario = { patchTokenExpiredOnce: true };
    const result = await api.updateMe({ name: 'An Mới' });
    expect(result.data).toMatchObject({ id: '1', name: 'An Mới' });
    const patches = calls.filter((call) => call.url.includes('/users/me') && call.init.method === 'PATCH');
    expect(patches).toHaveLength(2);
    expect(callsTo('/auth/refresh')).toHaveLength(1);
    expect(patches[0].init.headers.Authorization).toBe('Bearer tok1');
    expect(patches[1].init.headers.Authorization).toBe('Bearer tok2');
  });

  it('POST with retry:false and 401 TOKEN_EXPIRED still makes exactly one attempt', async () => {
    scenario = { postTokenExpired: true };
    await expect(request('/users/me/change-password', {
      method: 'POST', body: {}, auth: true, retry: false,
    })).rejects.toMatchObject({ status: 401, code: 'TOKEN_EXPIRED' });
    expect(callsTo('/users/me/change-password')).toHaveLength(1);
    expect(callsTo('/auth/refresh')).toHaveLength(0);
  });
});

describe('header scope', () => {
  function expectHeaderScope(init, { csrf = false, authorization, sessionId, credentials, accept } = {}) {
    if (csrf) expect(init.headers['X-EVRide-CSRF']).toBe('1');
    else expect(init.headers).not.toHaveProperty('X-EVRide-CSRF');
    if (authorization) expect(init.headers.Authorization).toBe(authorization);
    else expect(init.headers).not.toHaveProperty('Authorization');
    if (sessionId) expect(init.headers['X-Session-ID']).toBe(sessionId);
    else expect(init.headers).not.toHaveProperty('X-Session-ID');
    if (accept) expect(init.headers.Accept).toBe(accept);
    expect(init.credentials).toBe(credentials);
    expect(init.headers).not.toHaveProperty('X-Requested-With');
  }

  const headerCases = [
    { name: 'public GET sends no CSRF/Bearer/X-Session-ID and same-origin credentials',
      act: () => api.listStations(), expected: { credentials: 'same-origin' } },
    { name: 'auth GET sends Bearer and X-Session-ID, no CSRF, include credentials',
      act: () => api.me(), expected: { authorization: 'Bearer tok1', sessionId: 's1', credentials: 'include' } },
    { name: 'auth+csrf POST sends X-EVRide-CSRF: 1 plus Bearer and X-Session-ID',
      act: () => api.changePassword({ current_password: 'old-secret', new_password: 'new-secret-123' }),
      expected: { csrf: true, authorization: 'Bearer tok1', sessionId: 's1', credentials: 'include' },
      check: (call) => expect(call.init.method).toBe('POST') },
    { name: 'blob download keeps current include-credentials behavior with auth headers',
      act: () => api.downloadFile('42'),
      expected: { authorization: 'Bearer tok1', sessionId: 's1', credentials: 'include', accept: 'application/octet-stream' },
      check: (call, result) => {
        expect(result.filename).toBe('doc.png');
        expect(call.url).toContain('/files/42/download');
      } },
  ];

  it.each(headerCases)('$name', async ({ act, expected, check }) => {
    const result = await act();
    const call = calls.at(-1);
    expectHeaderScope(call.init, expected);
    check?.(call, result);
  });

  it('internal refresh is session+csrf only: no Authorization header', async () => {
    scenario = { getMe: 'token-expired-once' };
    await api.me();
    expectHeaderScope(callsTo('/auth/refresh')[0].init, { csrf: true, sessionId: 's1', credentials: 'include' });
  });

  it('/register is pre-session (no CSRF/Auth/X-Session-ID) and auto-login sends CSRF', async () => {
    const result = await api.register({ email: 'b@c.d', password: 'secret-long-12', name: 'B' });
    expect(result.autoLogin).toBe(true);
    const registerCall = callsTo('/auth/register')[0];
    expect(registerCall.init.method).toBe('POST');
    expectHeaderScope(registerCall.init, { credentials: 'same-origin' });
    expectHeaderScope(callsTo('/auth/login')[0].init, { csrf: true, credentials: 'include' });
  });
});

describe('fatal session clearing', () => {
  it.each(['json', 'blob'])('clears the same session on a terminal %s retry', async (kind) => {
    const mock = installTransport((url, init) => {
      if (url.endsWith('/auth/refresh')) return route(url, init);
      return err(401, init.headers.Authorization === 'Bearer tok1' ? 'TOKEN_EXPIRED' : 'SESSION_REVOKED', 'expired');
    });
    try {
      await expect(kind === 'json' ? api.me() : api.downloadFile('42')).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
      expect(getSnapshot().status).toBe('anonymous');
    } finally {
      mock.restore();
    }
  });

  it.each([
    'UNAUTHENTICATED', 'SESSION_INVALID', 'SESSION_EXPIRED', 'SESSION_REVOKED',
    'REFRESH_INVALID', 'REFRESH_EXPIRED', 'REFRESH_REUSED',
  ])('401 %s on an auth request clears the session', async (code) => {
    scenario = { getMe: 'fatal', fatalStatus: 401, fatalCode: code };
    await expect(api.me()).rejects.toMatchObject({ status: 401, code });
    expect(getSnapshot().status).toBe('anonymous');
    expect(getSnapshot().user).toBeNull();
  });

  it('403 ACCOUNT_DISABLED on an auth request clears the session', async () => {
    scenario = { getMe: 'fatal', fatalStatus: 403, fatalCode: 'ACCOUNT_DISABLED' };
    await expect(api.me()).rejects.toMatchObject({ status: 403, code: 'ACCOUNT_DISABLED' });
    expect(getSnapshot().status).toBe('anonymous');
  });

  it('fatal clearing also drops stored idempotency intents', async () => {
    scenario = { rentalFails: true };
    await expect(api.createRental({ vehicle_id: 'v1' }, { scope: 'transport:fatal' }))
      .rejects.toMatchObject({ status: 500 });
    expect(idemKeys()).toHaveLength(1);
    scenario = { getMe: 'fatal', fatalStatus: 401, fatalCode: 'SESSION_REVOKED' };
    await expect(api.me()).rejects.toMatchObject({ status: 401, code: 'SESSION_REVOKED' });
    expect(idemKeys()).toHaveLength(0);
    expect(getSnapshot().status).toBe('anonymous');
  });

  it('a failed login (auth:false) does not clear the existing session', async () => {
    scenario = { loginFails: true };
    await expect(api.login({ email: 'a@b.c', password: 'wrong' }))
      .rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(getSnapshot().status).toBe('authenticated');
    expect(getSnapshot().user).toEqual(USER1);
  });
});

describe('payload normalization safety', () => {
  it('strips prototype-pollution keys and coerces numeric ids to strings', async () => {
    scenario = { getMe: 'polluted' };
    const result = await api.me();
    expect(result.data.id).toBe('7');
    expect(result.data.truck_id).toBe('42');
    expect(result.data.nested.owner_id).toBe('9');
    expect(Object.hasOwn(result.data, '__proto__')).toBe(false);
    expect(Object.hasOwn(result.data, 'constructor')).toBe(false);
    expect(Object.hasOwn(result.data, 'prototype')).toBe(false);
    expect(Object.hasOwn(result.data.nested, '__proto__')).toBe(false);
    expect({}.polluted).toBeUndefined();
    expect(Object.prototype.polluted).toBeUndefined();
  });
});

describe('captureIdentity (session seam)', () => {
  it('matches only when userId, sessionId and epoch all match', async () => {
    const captured = captureIdentity();
    expect(captured).toMatchObject({ userId: '1', sessionId: 's1' });
    expect(captured.epoch).toBeTruthy();
    expect(isSameIdentity(captured)).toBe(true);
    expect(isSameIdentity(null)).toBe(false);
    expect(isSameIdentity({ ...captured, userId: '2' })).toBe(false);
    expect(isSameIdentity({ ...captured, sessionId: 'other' })).toBe(false);
    expect(isSameIdentity({ ...captured, epoch: 'other' })).toBe(false);
    await api.logout();
    expect(isSameIdentity(captured)).toBe(false);
  });
});

describe('stale identity error isolation', () => {
  async function switchToUser2() {
    await api.login({ email: 'b@b.c', password: 'secret-long' });
    expect(getSnapshot()).toMatchObject({ status: 'authenticated', sessionId: 'sB' });
  }

  it('a stale TOKEN_EXPIRED after an account switch does not refresh or retry', async () => {
    const gate = createDeferred();
    scenario = { meGate: gate, loginGrant: makeGrant(USER2, { accessToken: 'tokB', sessionId: 'sB' }) };
    const pending = api.me();
    const rejected = expect(pending).rejects.toMatchObject({ status: 401, code: 'TOKEN_EXPIRED' });
    await switchToUser2();
    gate.resolve(err(401, 'TOKEN_EXPIRED', 'access token expired'));
    await rejected;
    expect(callsTo('/auth/refresh')).toHaveLength(0);
    expect(calls.filter((call) => call.url.includes('/users/me')
      && call.init.headers.Authorization === 'Bearer tok1')).toHaveLength(1);
    expect(getSnapshot().user.id).toBe('2');
  });

  it('a stale terminal auth error after an account switch does not clear the newer session', async () => {
    const gate = createDeferred();
    scenario = { meGate: gate, loginGrant: makeGrant(USER2, { accessToken: 'tokB', sessionId: 'sB' }) };
    const pending = api.me();
    const rejected = expect(pending).rejects.toMatchObject({ status: 401, code: 'SESSION_REVOKED' });
    await switchToUser2();
    gate.resolve(err(401, 'SESSION_REVOKED', 'session revoked'));
    await rejected;
    expect(getSnapshot()).toMatchObject({ status: 'authenticated', sessionId: 'sB' });
    expect(getSnapshot().user.id).toBe('2');
  });

  it('a stale terminal auth error on a session request (logout) does not clear the newer session', async () => {
    const gate = createDeferred();
    scenario = { logoutGate: gate, loginGrant: makeGrant(USER2, { accessToken: 'tokB', sessionId: 'sB' }) };
    const pending = request('/auth/logout', {
      method: 'POST', body: {}, csrf: true, session: true, retry: false,
    });
    const rejected = expect(pending).rejects.toMatchObject({ status: 401, code: 'SESSION_REVOKED' });
    await switchToUser2();
    gate.resolve(err(401, 'SESSION_REVOKED', 'session revoked'));
    await rejected;
    expect(getSnapshot()).toMatchObject({ status: 'authenticated', sessionId: 'sB' });
    expect(getSnapshot().user.id).toBe('2');
  });
});

describe('shared auth policy edge cases', () => {
  it('does not send an already cancelled request to either transport', async () => {
    const signal = AbortSignal.abort();
    const before = calls.length;
    await expect(api.me({ signal })).rejects.toMatchObject({ name: 'AbortError' });
    await expect(api.downloadFile('42', { signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(before);
  });

  it('aborted request during refresh does not retry or clear the session', async () => {
    const refreshGate = createDeferred();
    const attempts = [];
    const mock = installTransport((url, init) => {
      if (url.endsWith('/auth/refresh')) return refreshGate.promise;
      if (url.includes('/users/me')) {
        attempts.push(init.headers.Authorization);
        return err(401, 'TOKEN_EXPIRED', 'expired');
      }
      return { status: 200, body: { data: null } };
    });
    try {
      const controller = new AbortController();
      const pending = request('/users/me', { auth: true, signal: controller.signal });
      const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      await vi.waitFor(() => {
        expect(mock.calls.some((call) => call.url.endsWith('/auth/refresh'))).toBe(true);
      });
      controller.abort();
      refreshGate.resolve({ status: 200, body: { data: grant('tok2') } });
      await rejected;
      expect(attempts).toEqual(['Bearer tok1']);
      expect(mock.calls.filter((call) => call.url.includes('/users/me'))).toHaveLength(1);
      expect(getSnapshot().status).toBe('authenticated');
      expect(getSnapshot().user.id).toBe('1');
    } finally {
      mock.restore();
    }
  });

  it('transient refresh failure keeps the session and never retries', async () => {
    let protectedAttempts = 0;
    const mock = installTransport((url) => {
      if (url.endsWith('/auth/refresh')) return err(503, 'DEPENDENCY_UNAVAILABLE', 'busy');
      protectedAttempts += 1;
      return err(401, 'TOKEN_EXPIRED', 'expired');
    });
    try {
      await expect(request('/users/me', { auth: true }))
        .rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
      expect(protectedAttempts).toBe(1);
      expect(getSnapshot().status).toBe('authenticated');
      expect(getSnapshot().user.id).toBe('1');
    } finally {
      mock.restore();
    }
  });

  it('second attempt TOKEN_EXPIRED stops after one retry and keeps the session', async () => {
    let protectedAttempts = 0;
    const mock = installTransport((url) => {
      if (url.endsWith('/auth/refresh')) return { status: 200, body: { data: grant('tok2') } };
      protectedAttempts += 1;
      return err(401, 'TOKEN_EXPIRED', 'expired');
    });
    try {
      await expect(api.me()).rejects.toMatchObject({ status: 401, code: 'TOKEN_EXPIRED' });
      expect(protectedAttempts).toBe(2);
      expect(mock.calls.filter((call) => call.url.endsWith('/auth/refresh'))).toHaveLength(1);
      expect(getSnapshot().status).toBe('authenticated');
    } finally {
      mock.restore();
    }
  });
});

describe('production HTTPS guard', () => {
  async function importWithBase(base) {
    vi.stubEnv('PROD', 'true');
    vi.stubEnv('VITE_API_BASE_URL', base);
    vi.resetModules();
    return import('./transport.js');
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('throws for non-localhost http in production and allows localhost', async () => {
    await expect(importWithBase('http://api.example.com/api/v1')).rejects.toThrow(/https/i);
    vi.unstubAllEnvs();
    vi.resetModules();
    const mod = await importWithBase('http://localhost:8000/api/v1');
    expect(typeof mod.request).toBe('function');
  });

  it('allows https and root-relative production bases', async () => {
    const httpsMod = await importWithBase('https://api.example.com/api/v1');
    expect(typeof httpsMod.request).toBe('function');
    vi.unstubAllEnvs();
    vi.resetModules();
    const relativeMod = await importWithBase('/api/v1');
    expect(typeof relativeMod.request).toBe('function');
  });

  it.each([
    ['protocol-relative', '//evil.example/api/v1'],
    ['loopback as username', 'http://localhost:8000@example.test/api/v1'],
    ['backslash', '/\\evil.example/api/v1'],
    ['embedded backslash', 'https://api.example.com\\@evil.example/api/v1'],
    ['newline', '/api/\nv1'],
    ['tab', '/api/\tv1'],
    ['leading space', ' /api/v1'],
  ])('rejects %s production base', async (_, base) => {
    await expect(importWithBase(base)).rejects.toThrow(/https/i);
  });

  it('builds a same-origin URL from a root-relative production base', async () => {
    const mod = await importWithBase('/api/v1');
    const urls = [];
    const restore = mod.setTransportForTests(async (url) => {
      urls.push(url);
      return new Response(JSON.stringify({ data: { ok: true } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    try {
      await mod.request('/stations', { query: { page: 2, q: 'a b' } });
    } finally {
      restore();
    }
    expect(urls).toEqual(['/api/v1/stations?page=2&q=a+b']);
    const resolved = new URL(urls[0], 'https://app.example');
    expect(resolved.origin).toBe('https://app.example');
    expect(resolved.pathname).toBe('/api/v1/stations');
  });
});
