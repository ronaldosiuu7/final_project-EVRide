import { apiRequest, encodeEntityId } from '../integrations/apiClient.js';

// --- Support Tickets ---
export function listTickets(params = {}, { signal } = {}) {
  return apiRequest('/support-tickets', { query: params, signal });
}

export function getTicket(ticketId, { signal } = {}) {
  return apiRequest(`/support-tickets/${encodeEntityId(ticketId)}`, { signal });
}

export function createTicket(rentalId, payload) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/support-tickets`, {
    method: 'POST',
    body: payload,
  });
}

export function updateTicket(ticketId, payload) {
  return apiRequest(`/support-tickets/${encodeEntityId(ticketId)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function listTicketAttachments(ticketId, params = {}, { signal } = {}) {
  return apiRequest('/files/attachments', {
    query: {
      owner_type: 'SUPPORT_TICKET',
      owner_id: encodeEntityId(ticketId),
      ...params,
    },
    signal,
  });
}

export function attachFileToTicket(fileId, supportTicketId, idempotencyKey) {
  return apiRequest(`/files/${encodeEntityId(fileId)}/attachments`, {
    method: 'POST',
    body: {
      purpose: 'TICKET_EVIDENCE',
      support_ticket_id: String(supportTicketId),
    },
    idempotencyKey,
  });
}

// --- Maintenance Orders ---
export function listMaintenanceOrders(params = {}, { signal } = {}) {
  return apiRequest('/maintenance-orders', { query: params, signal });
}

export function getMaintenanceOrder(orderId, { signal } = {}) {
  return apiRequest(`/maintenance-orders/${encodeEntityId(orderId)}`, { signal });
}

export function createMaintenanceOrder(payload, idempotencyKey) {
  return apiRequest('/maintenance-orders', {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}

export function startMaintenanceOrder(orderId, payload, idempotencyKey) {
  return apiRequest(`/maintenance-orders/${encodeEntityId(orderId)}/start`, {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}

export function completeMaintenanceOrder(orderId, payload, idempotencyKey) {
  return apiRequest(`/maintenance-orders/${encodeEntityId(orderId)}/complete`, {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}

export function cancelMaintenanceOrder(orderId, payload, idempotencyKey) {
  return apiRequest(`/maintenance-orders/${encodeEntityId(orderId)}/cancel`, {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}

// --- Customer Reviews ---
export function createRentalReview(rentalId, payload) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/review`, {
    method: 'POST',
    body: payload,
  });
}

// --- Public FAQ & Customer FAQ Chatbot ---
export function listFaqs({ signal } = {}) {
  return apiRequest('/faq', { signal });
}

export function getFaqSourceText(sourceIdOrUrl, { signal } = {}) {
  const raw = String(sourceIdOrUrl || '').trim();
  const match = raw.match(/\/faq\/sources\/([a-z0-9_-]+)(?:$|\?)/i);
  const path = match
    ? `/faq/sources/${encodeURIComponent(match[1])}`
    : `/faq/sources/${encodeURIComponent(raw)}`;

  return apiRequest(path, {
    method: 'GET',
    responseType: 'text',
    signal,
  });
}

export function postFaqChatbotMessage(message) {
  return apiRequest('/chatbot/messages', {
    method: 'POST',
    body: { message: String(message || '').trim() },
  });
}
