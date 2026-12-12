import { newIdempotencyKey, newRandomId } from './format.js';

const BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1').replace(/\/+$/, '');
// Fail closed: production builds must never send session credentials over
// cleartext http (localhost is exempt for local development).
if (import.meta.env.PROD && !/^https:\/\//i.test(BASE) && !/^http:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(BASE)) {
  throw new Error(`VITE_API_BASE_URL must use https in production (got ${BASE}).`);
}
const SESSION_KEY = 'evride.session';
const AUTH_LOCK = 'evride-auth';
const CHANNEL_NAME = 'evride-auth';
const TAB_ID = newRandomId('tab');

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message || code || 'Yêu cầu không thành công.');
    this.name = 'ApiError';
    this.status = status;
    this.code = code || null;
    this.details = details || null;
    this.fieldErrors = toFieldErrors(details);
  }
}

const FATAL_SESSION_CODES = [
  'UNAUTHENTICATED', 'SESSION_INVALID', 'SESSION_EXPIRED', 'SESSION_REVOKED',
  'REFRESH_INVALID', 'REFRESH_EXPIRED', 'REFRESH_REUSED',
];

function isFatalSessionError(error) {
  return error instanceof ApiError && error.status === 401 && FATAL_SESSION_CODES.includes(error.code);
}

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

function randomEpoch() {
  return newRandomId('epoch');
}

export function getSnapshot() {
  return { status: state.status, user: state.user, sessionId: state.sessionId, epoch: state.epoch };
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  const snapshot = getSnapshot();
  listeners.forEach((listener) => listener(snapshot));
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

function applyGrant(grant, broadcast = true) {
  if (!grant?.access_token) throw new ApiError(401, 'SESSION_INVALID', 'Phiên đăng nhập không hợp lệ.');
  const previousUserId = state.user?.id != null ? String(state.user.id) : null;
  const nextUserId = grant.user?.id != null ? String(grant.user.id) : null;
  state.accessToken = grant.access_token;
  state.sessionId = grant.session_id || state.sessionId || null;
  state.user = grant.user || state.user || null;
  state.epoch = state.epoch || readMeta().epoch || randomEpoch();
  state.status = 'authenticated';
  // Intents belong to the previous account: a different account signing in
  // (directly, or adopted here with no prior user) must never reuse them.
  if (nextUserId && nextUserId !== previousUserId) clearAllIntents();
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

function clearSession(broadcast = true) {
  const previousEpoch = state.epoch;
  const previousUserId = state.user?.id ?? null;
  resetSessionState();
  clearAllIntents();
  try { localStorage.setItem(SESSION_KEY, JSON.stringify({ logged_out: true })); } catch { /* storage disabled */ }
  emit();
  // A tab that never held a grant (both identifiers null) owns no session to
  // end, so it must not broadcast a logout that peers would accept.
  if (broadcast && (previousEpoch != null || previousUserId != null)) {
    getChannel()?.postMessage({ type: 'logout', tabId: TAB_ID, epoch: previousEpoch, userId: previousUserId });
  }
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

async function parseResponse(response) {
  const text = await response.text();
  const type = response.headers.get('content-type') || '';

  if (!response.ok) {
    if (text && type.includes('application/json')) {
      let payload;
      try { payload = JSON.parse(text); } catch { throw new ApiError(response.status, null, text); }
      const error = payload?.error || {};
      throw new ApiError(response.status, error.code, error.message, error.details);
    }
    throw new ApiError(response.status, null, text || 'Yêu cầu không thành công.');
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

async function rawRequest(path, options = {}) {
  const { method = 'GET', body, query, auth = false, csrf = false, session = false, signal, idempotencyKey } = options;
  const headers = { Accept: 'application/json' };
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (csrf) headers['X-EVRide-CSRF'] = '1';
  const sid = state.sessionId || readMeta().session_id;
  if ((session || auth) && sid) headers['X-Session-ID'] = sid;
  if (auth && state.accessToken) headers.Authorization = `Bearer ${state.accessToken}`;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

  let response;
  try {
    response = await transport(buildUrl(path, query), {
      method,
      headers,
      body: body === undefined ? undefined : (isForm ? body : JSON.stringify(body)),
      credentials: csrf || session || auth ? 'include' : 'same-origin',
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Không kết nối được máy chủ. Vui lòng thử lại.');
  }

  return parseResponse(response);
}

// Best-effort user sync. Uses rawRequest (not request) to avoid refresh recursion.
async function syncUser() {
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

function filenameFromDisposition(disposition) {
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition || '');
  if (utf8?.[1]) {
    try { return decodeURIComponent(utf8[1]); } catch { return utf8[1]; }
  }
  const plain = /filename="?([^";]+)"?/i.exec(disposition || '');
  return plain?.[1] || 'download';
}

async function rawBlobRequest(path, options = {}) {
  const { method = 'GET', query, auth = true, session = false, csrf = false, signal } = options;
  const headers = { Accept: 'application/octet-stream' };
  const sid = state.sessionId || readMeta().session_id;
  if ((session || auth) && sid) headers['X-Session-ID'] = sid;
  if (csrf) headers['X-EVRide-CSRF'] = '1';
  if (auth && state.accessToken) headers.Authorization = `Bearer ${state.accessToken}`;

  let response;
  try {
    response = await transport(buildUrl(path, query), { method, headers, credentials: 'include', signal });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Không kết nối được máy chủ. Vui lòng thử lại.');
  }

  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    const text = await response.text().catch(() => '');
    if (text && contentType.includes('application/json')) {
      let payload;
      try { payload = JSON.parse(text); } catch { throw new ApiError(response.status, null, text); }
      const error = payload?.error || {};
      throw new ApiError(response.status, error.code, error.message, error.details);
    }
    throw new ApiError(response.status, null, text || 'Không tải được tệp.');
  }

  const blob = await response.blob();
  return {
    blob,
    filename: filenameFromDisposition(response.headers.get('content-disposition')),
    contentType: response.headers.get('content-type') || blob.type || 'application/octet-stream',
  };
}

async function requestBlob(path, options = {}) {
  const { auth = true, retry = true, ...rest } = options;
  try {
    if (auth && !state.accessToken) await refreshSession();
    return await rawBlobRequest(path, { ...rest, auth });
  } catch (error) {
    if (auth && retry && error instanceof ApiError && error.status === 401 && error.code === 'TOKEN_EXPIRED') {
      await refreshSession();
      return rawBlobRequest(path, { ...rest, auth });
    }
    if (error instanceof ApiError && (auth || rest.session) && (isFatalSessionError(error) || (error.status === 403 && error.code === 'ACCOUNT_DISABLED'))) {
      clearSession();
    }
    throw error;
  }
}

async function request(path, options = {}) {
  const { auth = false, session = false, retry = true, ...rest } = options;
  try {
    if (auth && !state.accessToken) await refreshSession();
    return await rawRequest(path, { ...rest, auth, session });
  } catch (error) {
    const method = String(rest.method || 'GET').toUpperCase();
    if (auth && retry && method !== 'POST' && error instanceof ApiError && error.status === 401 && error.code === 'TOKEN_EXPIRED') {
      await refreshSession();
      return rawRequest(path, { ...rest, auth, session }); // original request retried at most once
    }
    // Login failures are csrf-only: never clear (or broadcast logout for) another tab's session.
    if (error instanceof ApiError && (auth || session) && (isFatalSessionError(error) || (error.status === 403 && error.code === 'ACCOUNT_DISABLED'))) {
      clearSession();
    }
    throw error;
  }
}

function refreshSession() {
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
      return { access_token: state.accessToken, session_id: state.sessionId, user: state.user };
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
      clearAllIntents();
      emit();
      throw new ApiError(401, 'SESSION_INVALID', 'Phiên đăng nhập đã thay đổi.');
    }
    const sessionId = state.sessionId || readMeta().session_id;
    if (!sessionId) {
      clearSession();
      throw new ApiError(401, 'SESSION_INVALID', 'Không tìm thấy phiên đăng nhập.');
    }
    try {
      const result = await rawRequest('/auth/refresh', { method: 'POST', body: {}, csrf: true, session: true });
      applyGrant(result.data, true);
      if (!state.user) await syncUser();
      return result.data;
    } catch (error) {
      clearSession();
      throw error;
    }
  }).finally(() => { refreshPromise = null; });
  return refreshPromise;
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

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function keyForIntent(scope, payload) {
  const fingerprint = stableStringify(payload ?? {});
  const existing = intentGet(scope);
  if (existing?.key && existing.fingerprint === fingerprint) return existing.key;
  const key = newIdempotencyKey();
  intentSet(scope, { key, fingerprint });
  return key;
}

async function idempotentPost(path, body, { scope, signal } = {}) {
  const idempotencyKey = keyForIntent(scope, body);
  const result = await request(path, { method: 'POST', body, auth: true, signal, idempotencyKey });
  clearIntent(scope);
  return result.data;
}

export const api = {
  login: async (credentials) => {
    const result = await request('/auth/login', { method: 'POST', body: credentials, csrf: true });
    applyGrant(result.data);
    await syncUser();
    return result.data;
  },
  register: async (payload) => {
    const result = await request('/auth/register', { method: 'POST', body: payload });
    // /auth/register creates the account only — sign in with the same credentials to open a session.
    try {
      const grant = await request('/auth/login', { method: 'POST', body: { email: payload.email, password: payload.password }, csrf: true });
      applyGrant(grant.data);
      await syncUser();
      return { ...result.data, autoLogin: true };
    } catch {
      return { ...result.data, autoLogin: false };
    }
  },
  logout: async () => {
    try {
      await request('/auth/logout', { method: 'POST', body: {}, csrf: true, session: true, retry: false });
    } finally {
      clearSession();
    }
  },
  me: (options = {}) => request('/users/me', { auth: true, ...options }),
  updateMe: (payload) => request('/users/me', { method: 'PATCH', body: payload, auth: true }),
  getDocuments: (query, options = {}) => request('/users/me/documents', { auth: true, query, ...options }),
  createDocument: (payload) => request('/users/me/documents', { method: 'POST', body: payload, auth: true }),
  getDocumentSensitive: (id, options = {}) => request(`/user-documents/${encodeURIComponent(id)}/sensitive`, { auth: true, ...options }),
  uploadFile: (formData, options = {}) => request('/files/upload', { method: 'POST', body: formData, auth: true, ...options }),
  downloadFile: (id, options = {}) => requestBlob(`/files/${encodeURIComponent(id)}/download`, { auth: true, ...options }),
  changePassword: (payload) => request('/users/me/change-password', { method: 'POST', body: payload, auth: true, csrf: true }),
  // Rental lifecycle. CUSTOMER may reserve/cancel/quote/view/review only.
  getWallet: (options = {}) => request('/wallets/me', { auth: true, ...options }),
  topUpWallet: (payload, { scope = 'topup:me', signal } = {}) => idempotentPost('/wallets/me/topups', payload, { scope, signal }),
  getWalletTransactions: (query, options = {}) => request('/wallets/me/transactions', { auth: true, query, ...options }),
  getRentals: (query, options = {}) => request('/rentals', { auth: true, query, ...options }),
  getRental: (id, options = {}) => request(`/rentals/${encodeURIComponent(id)}`, { auth: true, ...options }),
  createRental: (payload, { scope, signal } = {}) => idempotentPost('/rentals', payload, {
    scope: scope || `rental:${payload?.vehicle_id ?? 'unknown'}`, signal,
  }),
  cancelRental: (id, { scope, signal } = {}) => idempotentPost(`/rentals/${encodeURIComponent(id)}/cancel`, {}, {
    scope: scope || `cancel:${id}`, signal,
  }),
  getGpsLatest: (id, options = {}) => request(`/rentals/${encodeURIComponent(id)}/gps/latest`, { auth: true, ...options }),
  getGpsHistory: (id, query, options = {}) => request(`/rentals/${encodeURIComponent(id)}/gps`, { auth: true, query, ...options }),
  requestReturnQuote: (id, payload) => request(`/rentals/${encodeURIComponent(id)}/return-quote`, { method: 'POST', body: payload, auth: true }),
  getInvoice: (id, options = {}) => request(`/rentals/${encodeURIComponent(id)}/invoice`, { auth: true, ...options }),
  createReview: (id, payload) => request(`/rentals/${encodeURIComponent(id)}/review`, { method: 'POST', body: payload, auth: true }),
  getReview: (id, options = {}) => request(`/rentals/${encodeURIComponent(id)}/review`, { auth: true, ...options }),
  // Support / incidents / chatbot. Customer reports incidents through a support ticket:
  // the backend has no customer-callable incident-rewrite endpoint.
  getTickets: (query, options = {}) => request('/support-tickets', { auth: true, query, ...options }),
  getTicket: (id, options = {}) => request(`/support-tickets/${encodeURIComponent(id)}`, { auth: true, ...options }),
  createTicket: (rentalId, payload) => request(`/rentals/${encodeURIComponent(rentalId)}/support-tickets`, { method: 'POST', body: payload, auth: true }),
  attachTicketEvidence: (fileId, payload, { scope, signal } = {}) => idempotentPost(`/files/${encodeURIComponent(fileId)}/attachments`, payload, {
    scope: scope || `ticket-evidence:${payload?.support_ticket_id ?? fileId}`, signal,
  }),
  getTicketAttachments: (query, options = {}) => request('/files/attachments', { auth: true, query, ...options }),
  chat: (message, options = {}) => request('/chatbot/messages', { method: 'POST', body: { message }, auth: true, ...options }),
  refresh: refreshSession,
  restore: async () => {
    // Join before any refresh below waits on the auth lock.
    getChannel();
    const meta = readMeta();
    if (meta.logged_out || !meta.session_id) {
      // Intents from a previous account in this tab (e.g. before a reload)
      // must not survive into the next account that signs in here.
      clearAllIntents();
      state.status = 'anonymous';
      emit();
      return;
    }
    state.status = 'restoring';
    state.sessionId = meta.session_id;
    emit();
    try {
      await refreshSession();
      if (state.status === 'authenticated' && !state.user) await syncUser();
    } catch { /* clearSession already ran */ }
  },
  listStations: ({ page = 1, pageSize = 100, signal, ...query } = {}) => request(
    '/stations', { query: { ...query, page, page_size: pageSize }, signal },
  ),
  getStation: (id, { signal } = {}) => request(`/stations/${encodeURIComponent(id)}`, { signal }),
  listStationVehicles: (id, { page = 1, pageSize = 100, signal, ...query } = {}) => request(
    `/stations/${encodeURIComponent(id)}/vehicles`, { query: { ...query, page, page_size: pageSize }, signal },
  ),
  listVehicles: ({ page = 1, pageSize = 100, signal, ...query } = {}) => request(
    '/vehicles', { query: { ...query, page, page_size: pageSize }, signal },
  ),
  vehicle: (id, options = {}) => request(`/vehicles/${encodeURIComponent(id)}`, options),
  faq: (options = {}) => request('/faq', options),
  faqSource: (id, options = {}) => request(`/faq/sources/${encodeURIComponent(id)}`, options),
  // External place search adapter at the same seam: bypasses request() (no auth,
  // session refresh, or EVRide envelope) but stays interceptable via the transport.
  searchPlaces: async (term, { signal } = {}) => {
    const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=vn&limit=5&q=${encodeURIComponent(term)}`;
    const response = await transport(url, { signal, headers: { Accept: 'application/json' } });
    if (!response.ok) {
      throw new ApiError(response.status, 'PLACE_SEARCH_FAILED', 'Không tìm được địa điểm phù hợp.');
    }
    const data = await response.json();
    return Array.isArray(data) ? data : [];
  },
  promotions: (query, options = {}) => request('/promotions', { auth: true, query, ...options }),
  claimPromotion: (id, { scope, signal } = {}) => idempotentPost(`/promotions/${encodeURIComponent(id)}/claim`, {}, {
    scope: scope || `claim:${id}`, signal,
  }),
};
