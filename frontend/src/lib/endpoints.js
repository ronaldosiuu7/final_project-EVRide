// Domain endpoints: the public `api` object. Auth lifecycle transitions
// compose session.js primitives; customer money/rental mutations go through
// the idempotency intent store; everything else is a plain request. This
// module is the only one that knows product routes.

import { ApiError, request, requestBlob, transportFetch } from './transport.js';
import { idempotentPost } from './idempotency.js';
import { applyGrant, captureIdentity, clearSession, isSameIdentity, refreshSession, restoreSession, syncUser } from './session.js';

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
    const identity = captureIdentity();
    try {
      await request('/auth/logout', { method: 'POST', body: {}, csrf: true, session: true, retry: false });
    } finally {
      // A delayed logout response must not end a newer grant that replaced
      // the session being logged out (e.g. the user signed in again).
      if (isSameIdentity(identity)) clearSession();
    }
  },
  me: (options = {}) => request('/users/me', { auth: true, ...options }),
  updateMe: (payload) => request('/users/me', { method: 'PATCH', body: payload, auth: true }),
  getDocuments: (query, options = {}) => request('/users/me/documents', { auth: true, query, ...options }),
  createDocument: (payload, { scope, signal } = {}) => idempotentPost('/users/me/documents', payload, {
    scope: scope || `document:${payload?.file_id ?? payload?.document_type ?? 'unknown'}`, signal,
  }),
  getDocumentSensitive: (id, options = {}) => request(`/user-documents/${encodeURIComponent(id)}/sensitive`, { auth: true, ...options }),
  uploadFile: (formData, options = {}) => request('/files/upload', { method: 'POST', body: formData, auth: true, ...options }),
  downloadFile: (id, options = {}) => requestBlob(`/files/${encodeURIComponent(id)}/download`, { auth: true, ...options }),
  changePassword: (payload) => request('/users/me/change-password', { method: 'POST', body: payload, auth: true, csrf: true }),
  // Rental lifecycle. CUSTOMER may reserve/cancel/quote/view/review only.
  getWallet: (options = {}) => request('/wallets/me', { auth: true, ...options }),
  getWalletSummary: (options = {}) => request('/wallets/me/summary', { auth: true, ...options }),
  topUpWallet: (payload, { scope = 'topup:me', signal } = {}) => idempotentPost('/wallets/me/topups', payload, { scope, signal }),
  getMyTopups: (query, options = {}) => request('/wallets/me/topups', { auth: true, query, ...options }),
  getWalletTransactions: (query, options = {}) => request('/wallets/me/transactions', { auth: true, query, ...options }),
  getRentals: (query, options = {}) => request('/rentals', { auth: true, query, ...options }),
  getRentalSummary: (query, options = {}) => request('/users/me/rental-summary', { auth: true, query, ...options }),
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
  createTicket: (rentalId, payload, { scope, signal } = {}) => idempotentPost(`/rentals/${encodeURIComponent(rentalId)}/support-tickets`, payload, {
    scope: scope || `ticket:${rentalId}`, signal,
  }),
  attachTicketEvidence: (fileId, payload, { scope, signal } = {}) => idempotentPost(`/files/${encodeURIComponent(fileId)}/attachments`, payload, {
    scope: scope || `ticket-evidence:${payload?.support_ticket_id ?? fileId}`, signal,
  }),
  getTicketAttachments: (query, options = {}) => request('/files/attachments', { auth: true, query, ...options }),
  chat: (message, options = {}) => request('/chatbot/messages', { method: 'POST', body: { message }, auth: true, ...options }),
  refresh: refreshSession,
  restore: restoreSession,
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
    const response = await transportFetch(url, { signal, headers: { Accept: 'application/json' } });
    if (!response.ok) {
      throw new ApiError(response.status, 'PLACE_SEARCH_FAILED', 'Không tìm được địa điểm phù hợp.');
    }
    const data = await response.json();
    return Array.isArray(data) ? data : [];
  },
  // Staff analytics (backend /analytics/revenue; envelope data carries
  // total_revenue as a decimal string).
  analyticsRevenue: (options = {}) => request('/analytics/revenue', { auth: true, ...options }),
  promotions: (query, options = {}) => request('/promotions', { auth: true, query, ...options }),
  claimPromotion: (id, { scope, signal } = {}) => idempotentPost(`/promotions/${encodeURIComponent(id)}/claim`, {}, {
    scope: scope || `claim:${id}`, signal,
  }),
};
