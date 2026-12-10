import { api } from '../../lib/api.js';
import { haversine, toLatLng } from '../map/mapUtils.js';

// Canonical text normalization for catalog matching: strips Vietnamese
// diacritics (including đ/Đ), folds -/_ to spaces, trims, lowercases.
export function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .trim();
}

export const VEHICLE_STATUS_LABELS = {
  AVAILABLE: 'Sẵn sàng',
  RESERVED: 'Đã giữ xe',
  IN_RENT: 'Đang thuê',
  RETURN_PENDING: 'Chờ trả xe',
  MAINTENANCE: 'Đang bảo trì',
  INCIDENT_PENDING: 'Sự cố chờ xử lý',
};

export function labelForVehicleStatus(status) {
  return VEHICLE_STATUS_LABELS[status] || status || '';
}

const STATION_PHOTOS = [
  '/images/stations/station-1.jpg',
  '/images/stations/station-2.jpg',
  '/images/stations/station-3.jpg',
  '/images/stations/station-4.jpg',
  '/images/stations/station-5.jpg',
  '/images/stations/station-6.jpg',
  '/images/stations/station-7.jpg',
];

const STATION_NAME_MAP = [
  ['hoan kiem', STATION_PHOTOS[0]],
  ['ho tay', STATION_PHOTOS[1]],
  ['van mieu', STATION_PHOTOS[2]],
  ['pho co', STATION_PHOTOS[3]],
  ['de la thanh', STATION_PHOTOS[4]],
  ['cau giay', STATION_PHOTOS[5]],
  ['my dinh', STATION_PHOTOS[6]],
];

export const CITY_VEHICLE_PHOTOS = [
  '/images/vehicles/city-1.jpg',
  '/images/vehicles/city-2.jpg',
];

export const LONG_RANGE_VEHICLE_PHOTOS = [
  '/images/vehicles/long-range-1.jpg',
  '/images/vehicles/long-range-2.jpg',
];

export const VEHICLE_PHOTOS = [
  ...CITY_VEHICLE_PHOTOS,
  ...LONG_RANGE_VEHICLE_PHOTOS,
];

export const STATION_FALLBACK_PHOTO = STATION_PHOTOS[0];
export const VEHICLE_FALLBACK_PHOTO = CITY_VEHICLE_PHOTOS[0];

function photoFor(id, photos) {
  const sum = String(id ?? '').split('').reduce((total, char) => total + char.charCodeAt(0), 0);
  return photos[sum % photos.length];
}

export function photoForStation(stationOrId) {
  if (stationOrId && typeof stationOrId === 'object') {
    const normalizedName = normalizeText(stationOrId.name);
    const matched = STATION_NAME_MAP.find(([keyword]) => normalizedName.includes(keyword));
    if (matched) return matched[1];
    return photoFor(stationOrId.id, STATION_PHOTOS);
  }
  return photoFor(stationOrId, STATION_PHOTOS);
}

export function photoForVehicle(vehicleOrId) {
  if (vehicleOrId && typeof vehicleOrId === 'object') {
    const modelCode = String(vehicleOrId.model_code || vehicleOrId.model || '').toUpperCase();
    if (modelCode.includes('LONG')) {
      return photoFor(vehicleOrId.id, LONG_RANGE_VEHICLE_PHOTOS);
    }
    if (modelCode.includes('CITY')) {
      return photoFor(vehicleOrId.id, CITY_VEHICLE_PHOTOS);
    }
    return photoFor(vehicleOrId.id, VEHICLE_PHOTOS);
  }
  return photoFor(vehicleOrId, VEHICLE_PHOTOS);
}

export function directionsUrlForStation(station) {
  const coords = toLatLng(station);
  if (!coords) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${coords.join(',')}`;
}

// Searchable, paged station list. Defaults own the landing-preview shape
// (20 per page); callers with another intent pass pageSize explicitly.
export async function fetchStationPage({
  q = '',
  hasAvailableVehicles = false,
  hasReturnSpace = false,
  page = 1,
  pageSize = 20,
  signal,
} = {}) {
  const result = await api.listStations({
    q: q || undefined,
    has_available_vehicles: hasAvailableVehicles ? true : undefined,
    has_return_space: hasReturnSpace ? true : undefined,
    page,
    pageSize,
    signal,
  });
  const items = Array.isArray(result.data) ? result.data : [];
  const meta = result.meta || {};
  const resolvedPageSize = Number(meta.page_size ?? meta.pageSize) || pageSize;
  const total = Number(meta.total ?? items.length) || 0;
  return {
    data: items,
    meta: {
      total,
      page: Number(meta.page) || page,
      pageSize: resolvedPageSize,
      totalPages: Math.max(1, Math.ceil(total / resolvedPageSize)),
    },
  };
}

export async function fetchAllStations({ signal } = {}) {
  return (await api.listStations({ signal })).data;
}

export async function fetchStationById(id, { signal } = {}) {
  return (await api.getStation(id, { signal })).data;
}

export async function fetchVehiclesForStation(id, { signal } = {}) {
  return (await api.listStationVehicles(id, { signal })).data;
}

export async function fetchAllVehicles({ signal } = {}) {
  return (await api.listVehicles({ signal })).data;
}

// Best-effort name lookup: an id that fails to load is simply omitted.
export async function resolveStationNames(ids, { signal } = {}) {
  const results = await Promise.allSettled(
    (ids ?? []).map((id) => fetchStationById(id, { signal })
      .then((station) => [String(id), station?.name])
      .catch(() => [String(id), null])),
  );
  return Object.fromEntries(
    results.filter((r) => r.status === 'fulfilled' && r.value?.[1]).map((r) => r.value),
  );
}

export function stationNameMap(stations) {
  return Object.fromEntries((stations ?? []).map((station) => [String(station.id), station.name]));
}

export function vehicleNameMap(vehicles) {
  return Object.fromEntries((vehicles ?? []).map((vehicle) => [String(vehicle.id), vehicle.name]));
}

export function filterStationsByQuickFilter(stations, quick) {
  return (stations ?? []).filter((station) => {
    if (quick === 'available') return Number(station.available_vehicle_count) > 0;
    if (quick === 'return') return Number(station.available_spaces) > 0;
    return true;
  });
}

export function sortStationsByDistance(stations, reference) {
  const list = [...(stations ?? [])];
  if (!reference) return list;
  return list.sort((a, b) => {
    const da = haversine(reference, toLatLng(a));
    const db = haversine(reference, toLatLng(b));
    return (da ?? Infinity) - (db ?? Infinity);
  });
}

export function searchStationsByText(stations, query) {
  const term = normalizeText(query);
  if (!term) return [];
  return (stations ?? []).filter((station) => (
    normalizeText(`${station.name || ''} ${station.address || ''}`).includes(term)
  ));
}
