// @vitest-environment jsdom
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, captureIdentity, getSnapshot, isSameIdentity } from './api.js';
import { request } from './transport.js';
import { installTransport, makeGrant, makeUser, resetWebStorage } from './test-utils.js';

// Wave 0.5 locks for transport/session invariants (G4/G5). Session sync,
// refresh-lock and syncUser-discard behavior is already locked in
// api.session.test.js; idempotency reuse/rotation in api.test.js. This file
// covers the gaps: POST no-blind-retry, refresh-once for non-POST, header
// scope (CSRF/Bearer/X-Session-ID/credentials), fatal-session clearing,
// prototype-pollution stripping and numeric-id coercion.

const USER1 = makeUser({ id: '1', email: 'a@b.c' });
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
    return scenario.loginFails
      ? err(401, 'UNAUTHENTICATED', 'bad credentials')
      : { status: 200, body: { data: grant('tok1') } };
  }
  if (url.includes('/auth/refresh')) {
    return { status: 200, body: { data: grant('tok2') } };
  }
  if (url.includes('/auth/logout')) {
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

describe('production HTTPS guard', () => {
  it('throws for non-localhost http in production and allows localhost', async () => {
    try {
      vi.stubEnv('PROD', 'true');
      vi.stubEnv('VITE_API_BASE_URL', 'http://api.example.com/api/v1');
      vi.resetModules();
      await expect(import('./transport.js')).rejects.toThrow(/https/i);
      vi.unstubAllEnvs();
      vi.resetModules();
      vi.stubEnv('PROD', 'true');
      vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8000/api/v1');
      const mod = await import('./transport.js');
      expect(typeof mod.request).toBe('function');
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('allows same-origin relative path (/api/v1) in production and rejects protocol-relative (//host)', async () => {
    try {
      vi.stubEnv('PROD', 'true');
      vi.stubEnv('VITE_API_BASE_URL', '/api/v1');
      vi.resetModules();
      const mod = await import('./transport.js');
      expect(typeof mod.request).toBe('function');

      vi.unstubAllEnvs();
      vi.resetModules();
      vi.stubEnv('PROD', 'true');
      vi.stubEnv('VITE_API_BASE_URL', '//evil.example/api/v1');
      await expect(import('./transport.js')).rejects.toThrow(/https/i);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
