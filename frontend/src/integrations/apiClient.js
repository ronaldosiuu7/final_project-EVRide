// ADAPTER BOUNDARY FOR #15:
// Lớp giao tiếp HTTP mỏng dành cho khu vực STAFF/MANAGER.
// Khi #15 hoàn thiện API client dùng chung (kèm silent refresh khi gặp 401 TOKEN_EXPIRED),
// chỉ cần truyền qua `configurePlatformApi(...)` hoặc thay thế trực tiếp file này.

const DEFAULT_BASE_URL = 'http://localhost:8000/api/v1';
export const DEFAULT_TIMEOUT_MS = 30000;
const POSITIVE_ENTITY_ID_PATTERN = /^[1-9][0-9]*$/;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;

export const API_BASE_URL = String(
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL) || DEFAULT_BASE_URL
).replace(/\/$/, '');

function getAllowedApiOrigin() {
  try {
    const fallbackOrigin =
      typeof globalThis !== 'undefined' && globalThis.location?.origin
        ? globalThis.location.origin
        : 'http://localhost';
    return new URL(API_BASE_URL, fallbackOrigin).origin;
  } catch {
    return null;
  }
}

export function encodeEntityId(id) {
  const raw = String(id ?? '').trim();
  if (!POSITIVE_ENTITY_ID_PATTERN.test(raw)) {
    throw new ApiError(400, 'INVALID_REQUEST', 'Mã định danh không hợp lệ.');
  }
  return encodeURIComponent(raw);
}

export function createTimeoutSignal(externalSignal, timeoutMs = DEFAULT_TIMEOUT_MS) {
  if (typeof AbortController === 'undefined') {
    return { signal: externalSignal, didTimeout: () => false, cleanup: () => {} };
  }
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
      return { signal: controller.signal, didTimeout: () => false, cleanup: () => {} };
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let timer = null;
  if (typeof timeoutMs === 'number' && timeoutMs > 0 && Number.isFinite(timeoutMs)) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer !== null) clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    },
  };
}

export class ApiError extends Error {
  constructor(status, code, message, { details = null, meta = null, retryAfter = null } = {}) {
    super(message || code || 'API Error');
    this.name = 'ApiError';
    this.status = status;
    this.code = code || 'HTTP_ERROR';
    this.details = details;
    this.meta = meta;
    this.retryAfter = retryAfter;
  }
}

const AUTH_INVALID_CODES = new Set([
  'UNAUTHENTICATED',
  'TOKEN_EXPIRED',
  'SESSION_INVALID',
  'SESSION_EXPIRED',
  'SESSION_REVOKED',
  'REFRESH_INVALID',
  'REFRESH_EXPIRED',
  'REFRESH_REUSED',
]);

let platformHandlers = {
  getAccessToken: () => null,
  onAuthInvalid: null,
  onForbidden: null,
  customRequest: null,
};

export function configurePlatformApi(handlers = {}) {
  platformHandlers = {
    ...platformHandlers,
    ...handlers,
  };
}

export function getAccessToken() {
  return platformHandlers.getAccessToken ? platformHandlers.getAccessToken() : null;
}

export function buildQuery(params = {}) {
  const search = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    if (typeof value === 'boolean') {
      search.set(key, value ? 'true' : 'false');
      return;
    }
    search.set(key, String(value));
  });
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export function resolveApiUrl(pathOrUrl, query) {
  const raw = String(pathOrUrl ?? '').trim();
  if (!raw || CONTROL_CHAR_PATTERN.test(raw)) {
    throw new ApiError(400, 'INVALID_REQUEST', 'Đường dẫn API không hợp lệ.');
  }
  if (raw.startsWith('//')) {
    throw new ApiError(400, 'INVALID_REQUEST', 'Không cho phép URL thiếu giao thức hoặc khác nguồn.');
  }
  if (/(^|\/)\.\.(\/|$)/i.test(raw) || /%2e%2e/i.test(raw)) {
    throw new ApiError(400, 'INVALID_REQUEST', 'Đường dẫn API chứa ký tự điều hướng không hợp lệ.');
  }

  const queryStr = query ? buildQuery(query) : '';
  const allowedOrigin = getAllowedApiOrigin();

  if (/^https?:\/\//i.test(raw)) {
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      throw new ApiError(400, 'INVALID_REQUEST', 'URL API không hợp lệ.');
    }
    if (!allowedOrigin || parsed.origin !== allowedOrigin) {
      throw new ApiError(
        400,
        'INVALID_REQUEST',
        'Từ chối gửi yêu cầu kèm thông tin xác thực tới máy chủ khác nguồn.'
      );
    }
    return `${raw}${queryStr}`;
  }

  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    throw new ApiError(400, 'INVALID_REQUEST', 'Giao thức đường dẫn không được phép.');
  }

  const normalized = raw.startsWith('/') ? raw : `/${raw}`;
  // Hỗ trợ path đã chứa /api/v1 (ví dụ link trả về từ /user-documents/{id}/sensitive)
  if (normalized.startsWith('/api/v1/') && API_BASE_URL.endsWith('/api/v1')) {
    return `${API_BASE_URL.slice(0, -'/api/v1'.length)}${normalized}${queryStr}`;
  }
  return `${API_BASE_URL}${normalized}${queryStr}`;
}

export async function apiRequest(
  path,
  {
    method = 'GET',
    query,
    body,
    headers = {},
    idempotencyKey,
    credentials = 'include',
    skipAuthCallback = false,
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = {}
) {
  if (platformHandlers.customRequest) {
    return platformHandlers.customRequest(path, {
      method,
      query,
      body,
      headers,
      idempotencyKey,
      credentials,
      skipAuthCallback,
      signal,
      timeoutMs,
    });
  }

  const url = resolveApiUrl(path, query);
  const requestHeaders = {
    Accept: 'application/json',
    ...headers,
  };

  const token = getAccessToken();
  if (token && !requestHeaders.Authorization) {
    requestHeaders.Authorization = `Bearer ${token}`;
  }
  if (idempotencyKey) {
    requestHeaders['Idempotency-Key'] = idempotencyKey;
  }

  let requestBody = body;
  if (body !== undefined && body !== null && !(body instanceof FormData) && typeof body !== 'string') {
    if (!requestHeaders['Content-Type']) {
      requestHeaders['Content-Type'] = 'application/json';
    }
    requestBody = JSON.stringify(body);
  }

  const timeoutGuard = createTimeoutSignal(signal, timeoutMs);
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: requestHeaders,
      body: requestBody,
      credentials,
      signal: timeoutGuard.signal,
    });
  } catch (networkErr) {
    if (timeoutGuard.didTimeout()) {
      throw new ApiError(
        504,
        'REQUEST_TIMEOUT',
        'Yêu cầu tới máy chủ quá thời gian chờ. Vui lòng thử lại.'
      );
    }
    if (networkErr?.name === 'AbortError') {
      throw networkErr;
    }
    throw new ApiError(0, 'DEPENDENCY_UNAVAILABLE', 'Không thể kết nối tới máy chủ API EVRide.');
  } finally {
    timeoutGuard.cleanup();
  }

  const retryAfter = response.headers.get('Retry-After');
  let payload = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const errObj = payload?.error || {};
    const code = errObj.code || (response.status === 403 ? 'FORBIDDEN' : 'HTTP_ERROR');
    const message = errObj.message || `Yêu cầu thất bại (HTTP ${response.status}).`;
    const apiError = new ApiError(response.status, code, message, {
      details: errObj.details || null,
      meta: payload?.meta || null,
      retryAfter,
    });

    if (!skipAuthCallback) {
      if (
        (response.status === 401 && AUTH_INVALID_CODES.has(code)) ||
        (response.status === 403 && code === 'ACCOUNT_DISABLED')
      ) {
        platformHandlers.onAuthInvalid?.(apiError);
      } else if (response.status === 403) {
        platformHandlers.onForbidden?.(apiError);
      }
    }
    throw apiError;
  }

  return {
    data: payload?.data ?? payload,
    meta: payload?.meta ?? null,
  };
}
