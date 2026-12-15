// HTTP transport: URL building, envelope parsing, the fetch seam and the
// refresh-once retry policy. Deliberately session-free — identity state is
// injected by session.js via registerAuthHooks (token/session lookup,
// refresh, fatal-session clearing), so this module never imports session
// state and the dependency graph stays acyclic:
//   transport <- session <- idempotency <- endpoints <- api (facade)

import { ERROR_MESSAGES_BY_CODE } from '../utils/errorMessages.js';

const BASE = (import.meta.env?.VITE_API_BASE_URL || 'http://localhost:8000/api/v1').replace(/\/+$/, '');
// Fail closed: production builds must never send session credentials over
// cleartext http (localhost is exempt for local development).
if (import.meta.env?.PROD && !/^https:\/\//i.test(BASE) && !/^http:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(BASE)) {
  throw new Error(`VITE_API_BASE_URL must use https in production (got ${BASE}).`);
}
// Same request deadline as integrations/apiClient (15s), so token refresh and
// every lib-transport call cannot hang longer than the UI adapter would allow.
const parsedTimeout = Number(import.meta.env?.VITE_API_TIMEOUT_MS);
export const REQUEST_TIMEOUT_MS = Number.isFinite(parsedTimeout) && parsedTimeout >= 0 ? parsedTimeout : 15000;
export class ApiError extends Error {
  constructor(status, code, message, details, kind = null) {
    super(message || code || 'Yêu cầu không thành công.');
    this.name = 'ApiError';
    this.status = status;
    this.code = code || null;
    this.details = details || null;
    this.fieldErrors = toFieldErrors(details);
    this.kind = kind;
  }
}

// Single source of truth for "this error proves the session or account is
// gone". Enumerated from the backend emitters (app/api/v1/auth.py,
// app/core/auth_sessions.py, app/core/dependencies.py, app/core/auth_http.py)
// and matches the retired authSession manager's isTerminalAuthError, which
// excluded network/timeout/5xx/429/409 REFRESH_RETRY_UNAVAILABLE.
const TERMINAL_AUTH_CODES_BY_STATUS = new Map([
  [400, ['SESSION_SELECTION_REQUIRED', 'TOO_MANY_AUTH_COOKIES']],
  [401, [
    'UNAUTHENTICATED', 'SESSION_INVALID', 'SESSION_EXPIRED', 'SESSION_REVOKED',
    'REFRESH_INVALID', 'REFRESH_EXPIRED', 'REFRESH_REUSED',
  ]],
  [403, ['ACCOUNT_DISABLED']],
]);

export const TERMINAL_AUTH_ERROR_CODES = new Set(
  [...TERMINAL_AUTH_CODES_BY_STATUS.values()].flat(),
);

export function isTerminalAuthError(error) {
  if (!error || error.name === 'AbortError') return false;
  if (error.kind === 'network' || error.kind === 'timeout' || error.kind === 'server') return false;
  const status = Number(error.status) || 0;
  if (status === 0 || status >= 500 || status === 429) return false;
  const codes = TERMINAL_AUTH_CODES_BY_STATUS.get(status);
  return Boolean(codes && error.code && codes.includes(error.code));
}

// Auth hooks injected by session.js at startup. Until registration the
// transport behaves as signed-out (no token, refresh unavailable), which
// only matters for module-evaluation-time calls — none exist.
let authHooks = {
  getState: () => ({ accessToken: null, sessionId: null }),
  refresh: async () => { throw new ApiError(401, 'SESSION_INVALID', 'Không tìm thấy phiên đăng nhập.'); },
  clearSession: () => {},
};

export function registerAuthHooks(hooks) {
  authHooks = { ...authHooks, ...hooks };
}

function toFieldErrors(details) {
  const fields = details?.fields || details;
  const out = {};
  if (Array.isArray(fields)) {
    fields.forEach((field) => {
      const key = field.field || field.loc?.at?.(-1) || field.name;
      if (key) out[key] = field.message || 'Giá trị không hợp lệ.';
    });
  } else if (fields && typeof fields === 'object') {
    Object.entries(fields).forEach(([key, value]) => {
      out[key] = Array.isArray(value) ? value.join(', ') : String(value);
    });
  }
  return out;
}

// Serializers should return strings; coerce stray numeric ids so JS never treats them as numbers.
function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      const isId = key === 'id' || key.endsWith('_id');
      out[key] = isId && typeof item === 'number' ? String(item) : normalize(item);
    }
    return out;
  }
  return value;
}

function buildUrl(path, query) {
  const url = `${BASE}/${String(path).replace(/^\/+/, '')}`;
  const params = new URLSearchParams();
  Object.entries(query || {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    params.append(key, String(value));
  });
  const search = params.toString();
  return search ? `${url}?${search}` : url;
}

// Shared error-body parsing for the JSON and blob pipelines. Always throws;
// the fallback copy differs per pipeline and stays at the call sites.
function throwErrorBody(status, text, isJson, fallbackMessage) {
  if (text && isJson) {
    let payload;
    try { payload = JSON.parse(text); } catch { throw new ApiError(status, null, text); }
    const error = payload?.error || {};
    throw new ApiError(status, error.code, error.message, error.details);
  }
  throw new ApiError(status, null, text || fallbackMessage);
}

async function parseResponse(response) {
  const text = await response.text();
  const type = response.headers.get('content-type') || '';

  if (!response.ok) {
    throwErrorBody(response.status, text, type.includes('application/json'), 'Yêu cầu không thành công.');
  }

  if (!text) return { data: null, meta: {} };
  if (type.includes('text/plain')) return { data: text, meta: {}, text: true };

  let payload;
  try { payload = JSON.parse(text); } catch { throw new ApiError(response.status, null, 'Phản hồi máy chủ không hợp lệ.'); }
  if (payload && typeof payload === 'object' && ('data' in payload || 'meta' in payload)) {
    return { data: normalize(payload.data ?? null), meta: payload.meta || {} };
  }
  return { data: normalize(payload), meta: {} };
}

// Transport seam: production adapter is global fetch; tests swap in an in-memory one.
let transport = (url, init) => fetch(url, init);
// Test-only: returns a restore function. Not part of the caller interface.
export function setTransportForTests(fn) {
  const previous = transport;
  transport = fn;
  return () => { transport = previous; };
}

// Fetcher access for adapters that bypass request() by design
// (external place search): same test seam, no session semantics.
export function transportFetch(url, init) {
  return transport(url, init);
}

// Deadline + caller cancellation for one transport call. `didTimeout` lets the
// caller turn the abort into REQUEST_TIMEOUT (transient) instead of a
// user-cancelled AbortError, so a slow refresh never looks like a logout.
function createTimeoutSignal(callerSignal, timeoutMs) {
  const limit = Number.isFinite(timeoutMs) && timeoutMs >= 0 ? timeoutMs : REQUEST_TIMEOUT_MS;
  // A caller-supplied signal owns the call's lifetime and is forwarded as-is,
  // so cancellation identity reaches the fetch seam unchanged.
  if (callerSignal || !limit) {
    return { signal: callerSignal, didTimeout: () => false, cleanup: () => {} };
  }
  const controller = new AbortController();
  let timedOut = false;
  const timerId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, limit);
  const cleanup = () => clearTimeout(timerId);
  return { signal: controller.signal, didTimeout: () => timedOut, cleanup };
}

export async function rawRequest(path, options = {}) {
  const {
    method = 'GET', body, query, auth = false, csrf = false, session = false,
    signal, idempotencyKey, timeoutMs = REQUEST_TIMEOUT_MS,
  } = options;
  const headers = { Accept: 'application/json' };
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (csrf) headers['X-EVRide-CSRF'] = '1';
  const { sessionId: sid, accessToken } = authHooks.getState();
  if ((session || auth) && sid) headers['X-Session-ID'] = sid;
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

  const deadline = createTimeoutSignal(signal, timeoutMs);
  let response;
  try {
    response = await transport(buildUrl(path, query), {
      method,
      headers,
      body: body === undefined ? undefined : (isForm ? body : JSON.stringify(body)),
      credentials: csrf || session || auth ? 'include' : 'same-origin',
      signal: deadline.signal,
    });
  } catch (error) {
    if (deadline.didTimeout()) {
      throw new ApiError(0, 'REQUEST_TIMEOUT', ERROR_MESSAGES_BY_CODE.REQUEST_TIMEOUT, null, 'timeout');
    }
    if (error?.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Không kết nối được máy chủ. Vui lòng thử lại.');
  } finally {
    deadline.cleanup();
  }

  return parseResponse(response);
}

function filenameFromDisposition(disposition) {
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition || '');
  if (utf8?.[1]) {
    try { return decodeURIComponent(utf8[1]); } catch { return utf8[1]; }
  }
  const plain = /filename="?([^";]+)"?/i.exec(disposition || '');
  return plain?.[1] || 'download';
}

async function rawBlobRequest(path, options = {}) {
  const {
    method = 'GET', query, auth = true, session = false, csrf = false, signal,
    timeoutMs = REQUEST_TIMEOUT_MS,
  } = options;
  const headers = { Accept: 'application/octet-stream' };
  const { sessionId: sid, accessToken } = authHooks.getState();
  if ((session || auth) && sid) headers['X-Session-ID'] = sid;
  if (csrf) headers['X-EVRide-CSRF'] = '1';
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const deadline = createTimeoutSignal(signal, timeoutMs);
  let response;
  try {
    response = await transport(buildUrl(path, query), { method, headers, credentials: 'include', signal: deadline.signal });
  } catch (error) {
    if (deadline.didTimeout()) {
      throw new ApiError(0, 'REQUEST_TIMEOUT', ERROR_MESSAGES_BY_CODE.REQUEST_TIMEOUT, null, 'timeout');
    }
    if (error?.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Không kết nối được máy chủ. Vui lòng thử lại.');
  } finally {
    deadline.cleanup();
  }

  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    const text = await response.text().catch(() => '');
    throwErrorBody(response.status, text, contentType.includes('application/json'), 'Không tải được tệp.');
  }

  const blob = await response.blob();
  return {
    blob,
    filename: filenameFromDisposition(response.headers.get('content-disposition')),
    contentType: response.headers.get('content-type') || blob.type || 'application/octet-stream',
  };
}

// One retry policy for JSON + blob pipelines: refresh once on an expired
// access token, except for POST (a blind POST retry after TOKEN_EXPIRED is
// exactly what the server's idempotency scopes exist to make unnecessary),
// then retry the original request at most once. Only terminal session errors
// clear the local session: TOKEN_EXPIRED on its own never ends a session, and
// a transient refresh failure (network / timeout / 5xx / 429 / 409
// REFRESH_RETRY_UNAVAILABLE) leaves the session in place for a later retry.
// (Login itself is csrf-only: auth/session both false, so a login failure
// never clears another tab's session.)
function identitySnapshot() {
  const { sessionId, epoch, userId } = authHooks.getState();
  return { sessionId: sessionId ?? null, epoch: epoch ?? null, userId: userId ?? null };
}

function identityChanged(before, after) {
  return before.sessionId !== after.sessionId
    || before.epoch !== after.epoch
    || before.userId !== after.userId;
}

async function execute(path, options, rawFn) {
  const { auth = false, session = false, retry = true, ...rest } = options;
  const method = String(rest.method || 'GET').toUpperCase();
  try {
    if (auth && !authHooks.getState().accessToken) await authHooks.refresh();
    return await rawFn(path, { ...rest, auth, session });
  } catch (error) {
    if (auth && retry && method !== 'POST' && error instanceof ApiError && error.status === 401 && error.code === 'TOKEN_EXPIRED') {
      const beforeRefresh = identitySnapshot();
      await authHooks.refresh();
      const afterRefresh = identitySnapshot();
      // A logout or account switch while refresh was in flight means the
      // original 401 belongs to a session that no longer exists: surface it
      // instead of retrying with (and never clearing) the newer identity.
      if (!afterRefresh.sessionId || identityChanged(beforeRefresh, afterRefresh)) throw error;
      return rawFn(path, { ...rest, auth, session });
    }
    if (error instanceof ApiError && (auth || session) && isTerminalAuthError(error)) {
      authHooks.clearSession();
    }
    throw error;
  }
}

export function request(path, options = {}) {
  return execute(path, options, rawRequest);
}

export function requestBlob(path, options = {}) {
  const { auth = true, ...rest } = options;
  return execute(path, { ...rest, auth }, rawBlobRequest);
}
