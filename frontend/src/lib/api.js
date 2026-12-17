import { newIdempotencyKey } from './format.js';
import { clearAllIdempotencyKeys } from './idempotency.js';

const BASE = (import.meta.env?.VITE_API_BASE_URL || 'http://localhost:8000/api/v1').replace(/\/+$/, '');
const SESSION_KEY = 'evride.session';
const AUTH_LOCK = 'evride-auth';
const CHANNEL_NAME = 'evride-auth';
const TAB_ID = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `tab-${Date.now()}`;

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message || code || 'Yêu cầu không thành công.');
    this.name = 'ApiError';
    this.status = status;
    this.code = code || null;
    this.details = details || null;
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
let skipNextRestoreForBridgedGrant = false;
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
  return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `epoch-${Date.now()}`;
}

export function getSnapshot() {
  return { status: state.status, user: state.user, sessionId: state.sessionId, epoch: state.epoch };
}

export function getBridgeState() {
  return {
    status: state.status,
    accessToken: state.accessToken,
    user: state.user,
    sessionId: state.sessionId,
    epoch: state.epoch,
    loggedOut: Boolean(readMeta().logged_out),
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

function getChannel() {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = ({ data }) => {
      if (!data || data.tabId === TAB_ID) return;
      if (data.type === 'session') {
        // Only adopt a session from another tab when it is ours (same epoch) or we have none.
        if (state.epoch && data.epoch && data.epoch !== state.epoch) return;
        applyGrant(data.grant, false);
      } else if (data.type === 'logout' && (!data.epoch || !state.epoch || data.epoch === state.epoch)) {
        clearSession(false);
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

export function applyGrant(grant, broadcast = true, bridgeOptions = null) {
  if (!grant?.access_token) throw new ApiError(401, 'SESSION_INVALID', 'Phiên đăng nhập không hợp lệ.');
  const explicitEpoch = typeof bridgeOptions === 'string' ? bridgeOptions : bridgeOptions?.epoch || null;
  const markBridged = Boolean(bridgeOptions && typeof bridgeOptions === 'object' && bridgeOptions.skipNextRestore);
  const nextSessionId = grant.session_id || state.sessionId || null;
  const nextUser = grant.user || state.user || null;
  const resolvedEpoch = explicitEpoch || state.epoch || readMeta().epoch || randomEpoch();
  if (
    !broadcast
    && state.status === 'authenticated'
    && state.accessToken === grant.access_token
    && String(state.sessionId || '') === String(nextSessionId || '')
    && state.epoch === resolvedEpoch
    && JSON.stringify(state.user) === JSON.stringify(nextUser)
  ) {
    if (markBridged) skipNextRestoreForBridgedGrant = true;
    return;
  }
  state.accessToken = grant.access_token;
  state.sessionId = nextSessionId;
  state.user = nextUser;
  state.epoch = resolvedEpoch;
  state.status = 'authenticated';
  skipNextRestoreForBridgedGrant = markBridged;
  writeMeta({ session_id: state.sessionId, epoch: state.epoch, logged_out: false });
  emit();
  if (broadcast) getChannel()?.postMessage({ type: 'session', tabId: TAB_ID, epoch: state.epoch, grant });
}

export function clearSession(broadcast = true) {
  const previousEpoch = state.epoch;
  state.accessToken = null;
  state.user = null;
  state.sessionId = null;
  state.epoch = null;
  state.status = 'anonymous';
  skipNextRestoreForBridgedGrant = false;
  clearAllIdempotencyKeys();
  try { localStorage.setItem(SESSION_KEY, JSON.stringify({ logged_out: true })); } catch { /* storage disabled */ }
  emit();
  if (broadcast) getChannel()?.postMessage({ type: 'logout', tabId: TAB_ID, epoch: previousEpoch });
}

// Serializers should return strings; coerce stray numeric ids so JS never treats them as numbers.
function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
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
    response = await fetch(buildUrl(path, query), {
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
  try {
    const result = await rawRequest('/users/me', { auth: true });
    const user = result?.data;
    if (user && typeof user === 'object' && user.id) {
      state.user = user;
      emit();
    }
  } catch { /* the login/refresh grant already carries user data */ }
}

export function applyUser(user) {
  if (!user || typeof user !== 'object') return;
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
    response = await fetch(buildUrl(path, query), { method, headers, credentials: 'include', signal });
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
  const tokenBeforeLock = state.accessToken;
  refreshPromise = withAuthLock(async () => {
    // Another tab may have rotated the session while we waited for the lock.
    if (state.accessToken && state.accessToken !== tokenBeforeLock) {
      return { access_token: state.accessToken, session_id: state.sessionId, user: state.user };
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

export function extractFieldErrors(error) {
  const fields = error?.details?.fields || error?.details;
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
  me: () => request('/users/me', { auth: true }),
  updateMe: (payload) => request('/users/me', { method: 'PATCH', body: payload, auth: true }),
  getDocuments: (query, options = {}) => request('/users/me/documents', { auth: true, query, ...options }),
  createDocument: (payload) => request('/users/me/documents', { method: 'POST', body: payload, auth: true }),
  getDocumentSensitive: (id) => request(`/user-documents/${encodeURIComponent(id)}/sensitive`, { auth: true }),
  uploadFile: (formData, options = {}) => request('/files/upload', { method: 'POST', body: formData, auth: true, ...options }),
  downloadFile: (id, options = {}) => requestBlob(`/files/${encodeURIComponent(id)}/download`, { auth: true, ...options }),
  changePassword: (payload) => request('/users/me/change-password', { method: 'POST', body: payload, auth: true, csrf: true }),
  // Rental lifecycle. CUSTOMER may reserve/cancel/quote/view/review only.
  getWallet: () => request('/wallets/me', { auth: true }),
  topUpWallet: (payload, idempotencyKey) => request('/wallets/me/topups', { method: 'POST', body: payload, auth: true, idempotencyKey }),
  getWalletTransactions: (query, options = {}) => request('/wallets/me/transactions', { auth: true, query, ...options }),
  getRentals: (query, options = {}) => request('/rentals', { auth: true, query, ...options }),
  getRental: (id, options = {}) => request(`/rentals/${encodeURIComponent(id)}`, { auth: true, ...options }),
  createRental: (payload, idempotencyKey) => request('/rentals', { method: 'POST', body: payload, auth: true, idempotencyKey }),
  cancelRental: (id, idempotencyKey) => request(`/rentals/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: {}, auth: true, idempotencyKey }),
  getGpsLatest: (id) => request(`/rentals/${encodeURIComponent(id)}/gps/latest`, { auth: true }),
  getGpsHistory: (id, query) => request(`/rentals/${encodeURIComponent(id)}/gps`, { auth: true, query }),
  requestReturnQuote: (id, payload) => request(`/rentals/${encodeURIComponent(id)}/return-quote`, { method: 'POST', body: payload, auth: true }),
  getInvoice: (id) => request(`/rentals/${encodeURIComponent(id)}/invoice`, { auth: true }),
  createReview: (id, payload) => request(`/rentals/${encodeURIComponent(id)}/review`, { method: 'POST', body: payload, auth: true }),
  getReview: (id) => request(`/rentals/${encodeURIComponent(id)}/review`, { auth: true }),
  // Support / incidents / chatbot. Customer reports incidents through a support ticket:
  // the backend has no customer-callable incident-rewrite endpoint.
  getTickets: (query, options = {}) => request('/support-tickets', { auth: true, query, ...options }),
  getTicket: (id, options = {}) => request(`/support-tickets/${encodeURIComponent(id)}`, { auth: true, ...options }),
  createTicket: (rentalId, payload) => request(`/rentals/${encodeURIComponent(rentalId)}/support-tickets`, { method: 'POST', body: payload, auth: true }),
  attachTicketEvidence: (fileId, payload, idempotencyKey) => request(`/files/${encodeURIComponent(fileId)}/attachments`, { method: 'POST', body: payload, auth: true, idempotencyKey }),
  getTicketAttachments: (query, options = {}) => request('/files/attachments', { auth: true, query, ...options }),
  chat: (message, options = {}) => request('/chatbot/messages', { method: 'POST', body: { message }, auth: true, ...options }),
  refresh: refreshSession,
  restore: async () => {
    const meta = readMeta();
    if (
      !meta.logged_out
      && skipNextRestoreForBridgedGrant
      && state.status === 'authenticated'
      && state.accessToken
      && state.user
      && (!meta.session_id || String(state.sessionId) === String(meta.session_id))
      && (!meta.epoch || !state.epoch || String(state.epoch) === String(meta.epoch))
    ) {
      skipNextRestoreForBridgedGrant = false;
      return;
    }
    if (meta.logged_out || !meta.session_id) {
      skipNextRestoreForBridgedGrant = false;
      state.status = 'anonymous';
      emit();
      return;
    }
    skipNextRestoreForBridgedGrant = false;
    state.status = 'restoring';
    state.sessionId = meta.session_id;
    emit();
    try {
      await refreshSession();
      if (state.status === 'authenticated' && !state.user) await syncUser();
    } catch { /* clearSession already ran */ }
  },
  stations: (query, options = {}) => request('/stations', { query, ...options }),
  station: (id, options = {}) => request(`/stations/${encodeURIComponent(id)}`, options),
  stationVehicles: (id, query, options = {}) => request(`/stations/${encodeURIComponent(id)}/vehicles`, { query, ...options }),
  vehicles: (query, options = {}) => request('/vehicles', { query, ...options }),
  vehicle: (id, options = {}) => request(`/vehicles/${encodeURIComponent(id)}`, options),
  faq: (options = {}) => request('/faq', options),
  faqSource: (id, options = {}) => request(`/faq/sources/${encodeURIComponent(id)}`, options),
  promotions: (query, options = {}) => request('/promotions', { auth: true, query, ...options }),
  claimPromotion: (id, idempotencyKey = newIdempotencyKey()) => request(`/promotions/${encodeURIComponent(id)}/claim`, {
    method: 'POST', body: {}, auth: true, idempotencyKey,
  }),
};
