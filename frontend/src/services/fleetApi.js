import { apiRequest, encodeEntityId } from '../integrations/apiClient.js';

export function listStations(params = {}, { signal } = {}) {
  return apiRequest('/stations', { query: params, signal });
}

export function getStation(stationId, { signal } = {}) {
  return apiRequest(`/stations/${encodeEntityId(stationId)}`, { signal });
}

export function listStationVehicles(stationId, params = {}, { signal } = {}) {
  return apiRequest(`/stations/${encodeEntityId(stationId)}/vehicles`, { query: params, signal });
}

export function listAdminStations(params = {}, { signal } = {}) {
  return apiRequest('/admin/stations', { query: params, signal });
}

export function createStation(payload) {
  return apiRequest('/stations', {
    method: 'POST',
    body: payload,
  });
}

export function updateStation(stationId, payload) {
  return apiRequest(`/stations/${encodeEntityId(stationId)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function listVehicles(params = {}, { signal } = {}) {
  return apiRequest('/vehicles', { query: params, signal });
}

export function getVehicle(vehicleId, { signal } = {}) {
  return apiRequest(`/vehicles/${encodeEntityId(vehicleId)}`, { signal });
}

export function createVehicle(payload) {
  return apiRequest('/vehicles', {
    method: 'POST',
    body: payload,
  });
}

export function updateVehicle(vehicleId, payload) {
  return apiRequest(`/vehicles/${encodeEntityId(vehicleId)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function updateVehicleBattery(vehicleId, payload) {
  return apiRequest(`/vehicles/${encodeEntityId(vehicleId)}/battery`, {
    method: 'PATCH',
    body: payload,
  });
}

export function updateVehicleStatus(vehicleId, payload, idempotencyKey) {
  return apiRequest(`/vehicles/${encodeEntityId(vehicleId)}/status`, {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}

export function moveVehicle(vehicleId, payload, idempotencyKey) {
  return apiRequest(`/vehicles/${encodeEntityId(vehicleId)}/move`, {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}

export function listVehicleMoveHistory(vehicleId, params = {}, { signal } = {}) {
  return apiRequest(`/vehicles/${encodeEntityId(vehicleId)}/move-history`, { query: params, signal });
}

export function listPrices(params = {}, { signal } = {}) {
  return apiRequest('/prices', { query: params, signal });
}

export function getPrice(priceId, { signal } = {}) {
  return apiRequest(`/prices/${encodeEntityId(priceId)}`, { signal });
}

export function createPriceVersion(payload, idempotencyKey) {
  return apiRequest('/prices', {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}
