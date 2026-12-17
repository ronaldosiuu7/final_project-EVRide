// Shared auth decision policy for both HTTP adapters (lib/transport and
// integrations/apiClient). Pure helpers only: no session state, no transport
// imports, so both adapters agree on refresh eligibility, identity matching
// and terminal-session clearing without depending on each other.

// Single source of truth for "this error proves the session or account is
// gone". Enumerated from the backend emitters (app/api/v1/auth.py,
// app/core/auth_sessions.py, app/core/dependencies.py, app/core/auth_http.py)
// and excludes network/timeout/5xx/429/409 REFRESH_RETRY_UNAVAILABLE.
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

export function sameActiveSession(sent, live) {
  return Boolean(sent?.sessionId && !live.isLoggingOut
    && sent.sessionId === live.sessionId
    && sent.epoch === live.epoch
    && sent.userId === live.userId);
}

// Only the session that sent a request may be affected by its response.
export function authFailureAction(error, sent, live, { method, allowRefresh }) {
  if (!sameActiveSession(sent, live)) return 'ignore';
  if (isTerminalAuthError(error)) return 'clear';
  if (allowRefresh && method !== 'POST' && error.status === 401 && error.code === 'TOKEN_EXPIRED') {
    return 'refresh';
  }
  return 'ignore';
}
