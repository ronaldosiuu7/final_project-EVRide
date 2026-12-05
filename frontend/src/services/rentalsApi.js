import { apiRequest, encodeEntityId } from '../integrations/apiClient.js';

export function createRental(payload, idempotencyKey) {
  return apiRequest('/rentals', {
    method: 'POST',
    body: {
      vehicle_id: String(payload.vehicle_id),
      pickup_station_id: String(payload.pickup_station_id),
    },
    idempotencyKey,
  });
}

export function cancelRental(rentalId, idempotencyKey) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/cancel`, {
    method: 'POST',
    body: {},
    idempotencyKey,
  });
}

export function listRentals(params = {}, { signal } = {}) {
  return apiRequest('/rentals', { query: params, signal });
}

export function getRental(rentalId, { signal } = {}) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}`, { signal });
}

export function pickupRental(rentalId, payload, idempotencyKey) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/pickup`, {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}

export function cancelOperationalRental(rentalId, payload, idempotencyKey) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/cancel-operational`, {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}

export function initiateReturn(rentalId, payload, idempotencyKey) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/initiate-return`, {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}

export function createReturnQuote(rentalId, payload) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/return-quote`, {
    method: 'POST',
    body: payload,
  });
}

export function settleReturn(rentalId, payload, idempotencyKey) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/return`, {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}

export function listRentalHandovers(rentalId, params = {}, { signal } = {}) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/handovers`, { query: params, signal });
}

export function getRentalInvoice(rentalId, { signal } = {}) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/invoice`, { signal });
}

export function listRentalTransactions(rentalId, params = {}, { signal } = {}) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/transactions`, { query: params, signal });
}

export function getLatestRentalGps(rentalId, { signal } = {}) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/gps/latest`, { signal });
}

export function listRentalGpsHistory(rentalId, params = {}, { signal } = {}) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/gps`, { query: params, signal });
}

export function postDemoRentalGps(rentalId, payload, idempotencyKey) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/gps`, {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}

export function getRentalReview(rentalId, { signal } = {}) {
  return apiRequest(`/rentals/${encodeEntityId(rentalId)}/review`, { signal });
}

export function listDueCheckIns(params = {}, { signal } = {}) {
  return apiRequest('/rental-check-ins', { query: params, signal });
}

export function recordCheckIn(rentalId, payload, idempotencyKey) {
  return apiRequest(`/rental-check-ins/${encodeEntityId(rentalId)}`, {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}
