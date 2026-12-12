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

// Vehicle status labels now live in the canonical status vocabulary;
// re-exported here so landing/admin/map importers keep working unchanged.
export {
  VEHICLE_STATUS_LABELS,
  labelForVehicleStatus,
} from '../customer/statusVocabulary.js';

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

// One station filter model. Canonical shape:
// { hasAvailableVehicles, hasReturnSpace, sortNearest } (booleans).
// Semantics kept explicit: the landing toggles are two independent booleans
// and can combine (server ANDs them); the map 'quick' enum is single-select
// ('all' | 'available' | 'return'), so quick-derived filters set at most one
// boolean. normalizeStationFilter accepts either vocabulary (canonical,
// snake_case legacy, or quick enum); explicit boolean keys win over quick.
export function normalizeStationFilter(filter) {
  const input = filter && typeof filter === 'object' ? filter : {};
  const hasVehiclesKey = 'hasAvailableVehicles' in input || 'has_available_vehicles' in input;
  const hasReturnKey = 'hasReturnSpace' in input || 'has_return_space' in input;
  let hasAvailableVehicles = false;
  let hasReturnSpace = false;
  if (hasVehiclesKey || hasReturnKey) {
    hasAvailableVehicles = Boolean(input.hasAvailableVehicles ?? input.has_available_vehicles);
    hasReturnSpace = Boolean(input.hasReturnSpace ?? input.has_return_space);
  } else if (input.quick === 'available') {
    hasAvailableVehicles = true;
  } else if (input.quick === 'return') {
    hasReturnSpace = true;
  }
  return { hasAvailableVehicles, hasReturnSpace, sortNearest: Boolean(input.sortNearest) };
}

export function stationFilterForQuick(quick, { sortNearest = false } = {}) {
  return normalizeStationFilter({ quick, sortNearest });
}

// Inverse of stationFilterForQuick. Both booleans true has no quick value
// (single-select map chips cannot represent it) and returns null.
export function quickForStationFilter(filter) {
  const { hasAvailableVehicles, hasReturnSpace } = normalizeStationFilter(filter);
  if (hasAvailableVehicles && hasReturnSpace) return null;
  if (hasAvailableVehicles) return 'available';
  if (hasReturnSpace) return 'return';
  return 'all';
}

export function stationFilterToQueryParams(filter) {
  const { hasAvailableVehicles, hasReturnSpace } = normalizeStationFilter(filter);
  return {
    has_available_vehicles: hasAvailableVehicles ? true : undefined,
    has_return_space: hasReturnSpace ? true : undefined,
  };
}

export function stationFilterPredicate(filter) {
  const { hasAvailableVehicles, hasReturnSpace } = normalizeStationFilter(filter);
  return (station) => (
    (!hasAvailableVehicles || Number(station.available_vehicle_count) > 0)
    && (!hasReturnSpace || Number(station.available_spaces) > 0)
  );
}

// Searchable, paged station list. Defaults own the landing-preview shape
// (20 per page); callers with another intent pass pageSize explicitly.
// Availability intent arrives either as the legacy boolean pair or as a
// `filter` in any vocabulary normalizeStationFilter accepts (filter wins).
export async function fetchStationPage({
  q = '',
  hasAvailableVehicles = false,
  hasReturnSpace = false,
  filter,
  page = 1,
  pageSize = 20,
  signal,
} = {}) {
  const result = await api.listStations({
    q: q || undefined,
    ...stationFilterToQueryParams(filter ?? { hasAvailableVehicles, hasReturnSpace }),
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

const FETCH_ALL_PAGE_SIZE = 100;

function abortError(signal) {
  if (signal?.reason) return signal.reason;
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError(signal);
}

// Paging policy owned here: sweep pages of FETCH_ALL_PAGE_SIZE until the
// envelope says complete. Backend list meta is { page, page_size, total }
// (make_list_response) — there is no total_pages field — so completion is
// collected >= meta.total. Fallback when meta.total is absent (envelope
// without meta): a short page (< page_size items) ends the sweep.
// An empty page also breaks the loop so an inconsistent total cannot spin.
async function fetchAllPages(listPage, { signal } = {}) {
  const all = [];
  for (let page = 1; ; page += 1) {
    throwIfAborted(signal);
    const result = await listPage({ page, pageSize: FETCH_ALL_PAGE_SIZE, signal });
    throwIfAborted(signal);
    const items = Array.isArray(result.data) ? result.data : [];
    all.push(...items);
    const meta = result.meta || {};
    const hasTotal = meta.total !== undefined && meta.total !== null && Number.isFinite(Number(meta.total));
    if (hasTotal) {
      if (all.length >= Number(meta.total) || items.length === 0) break;
    } else if (items.length < (Number(meta.page_size ?? meta.pageSize) || FETCH_ALL_PAGE_SIZE)) {
      break;
    }
  }
  return all;
}

// In-flight dedupe for full sweeps: concurrent identical fetchAll calls
// (same resource; fetchAllStations/fetchAllVehicles take no params besides
// `signal`, so the resource key is the whole effective-params key) share one
// underlying page sequence. Boundary: only these two parameterless sweeps
// dedupe — fetchStationPage (explicit paging) and the per-id GETs in
// resolveStationNames never join a sweep. The entry is dropped as soon as
// the sweep settles, so sequential calls refetch exactly as before (no
// long-lived cache; a cached list/name would go stale — see
// resolveStationNames).
//
// Abort design (rejected alternatives: passing one caller's signal to the
// shared sweep — that caller's abort would cancel everyone;
// AbortSignal.any(signals) — aborts when ANY caller aborts, same flaw;
// never aborting the sweep — keeps fetching pages after the last caller
// leaves): the shared sweep runs on an internal AbortController that aborts
// only when the LAST participant's signal aborts (refcount), and each caller
// races that shared promise against its own signal. An aborting caller
// therefore rejects with abortError(its signal) exactly as a solo sweep does
// today, while other participants continue unaffected. Consequence: the
// transport no longer receives any one caller's signal; it receives the
// shared internal signal (identical on every page of a sweep).
const inFlightSweeps = new Map();

function sharedFetchAll(key, listPage, signal) {
  throwIfAborted(signal);
  let entry = inFlightSweeps.get(key);
  // A settled or internally-aborted entry whose drop microtask has not run
  // yet must not be joined: replace it so the new caller starts fresh.
  if (entry && (entry.settled || entry.controller.signal.aborted)) entry = undefined;
  if (!entry) {
    const controller = new AbortController();
    const promise = fetchAllPages(listPage, { signal: controller.signal });
    entry = { controller, promise, participants: new Set(), settled: false };
    inFlightSweeps.set(key, entry);
    const drop = () => {
      entry.settled = true;
      if (inFlightSweeps.get(key) === entry) inFlightSweeps.delete(key);
    };
    promise.then(drop, drop);
  }
  const participant = {};
  entry.participants.add(participant);
  // Signals without addEventListener (never produced by useAsync or
  // browsers) fall back to an abort check when the sweep settles.
  if (!signal || typeof signal.addEventListener !== 'function') {
    return entry.promise.then(
      (items) => {
        entry.participants.delete(participant);
        throwIfAborted(signal);
        // Per-caller copy: one caller mutating its array cannot corrupt peers.
        return items.slice();
      },
      (error) => {
        entry.participants.delete(participant);
        throw error;
      },
    );
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      signal.removeEventListener?.('abort', onAbort);
      entry.participants.delete(participant);
      if (entry.participants.size === 0) entry.controller.abort(abortError(signal));
      reject(abortError(signal));
    };
    const leave = () => {
      signal.removeEventListener?.('abort', onAbort);
      entry.participants.delete(participant);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
      return;
    }
    entry.promise.then(
      (items) => {
        if (settled) return;
        settled = true;
        leave();
        try {
          throwIfAborted(signal);
        } catch (error) {
          reject(error);
          return;
        }
        resolve(items.slice());
      },
      (error) => {
        if (settled) return;
        settled = true;
        leave();
        reject(error);
      },
    );
  });
}

export async function fetchAllStations({ signal } = {}) {
  return sharedFetchAll('stations', (args) => api.listStations(args), signal);
}

export async function fetchStationById(id, { signal } = {}) {
  return (await api.getStation(id, { signal })).data;
}

export async function fetchVehiclesForStation(id, { signal } = {}) {
  return (await api.listStationVehicles(id, { signal })).data;
}

export async function fetchAllVehicles({ signal } = {}) {
  return sharedFetchAll('vehicles', (args) => api.listVehicles(args), signal);
}

// Best-effort name lookup: an id that fails to load is simply omitted
// (an abort is not a failed id — it rejects instead of being swallowed).
// No ids filter exists on /stations (only q/has_*/page/page_size, max 100),
// so bulk means one full paged sweep via fetchAllStations; individual GETs
// run only for ids the sweep did not cover (or all ids if the sweep fails).
// Call-scoped only, no module cache: a cached name would go stale on rename
// with no invalidation hook in this module.
export async function resolveStationNames(ids, { signal } = {}) {
  const wanted = [...new Set((ids ?? []).filter((id) => id !== null && id !== undefined && id !== '').map(String))];
  if (!wanted.length) return {};
  throwIfAborted(signal);
  const names = {};
  let missing = wanted;
  try {
    const byId = stationNameMap(await fetchAllStations({ signal }));
    throwIfAborted(signal);
    for (const id of wanted) {
      if (byId[id]) names[id] = byId[id];
    }
    missing = wanted.filter((id) => !names[id]);
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw error;
    missing = wanted;
  }
  if (!missing.length) return names;
  throwIfAborted(signal);
  const entries = await Promise.all(missing.map(async (id) => {
    try {
      const station = await fetchStationById(id, { signal });
      return station?.name ? [id, station.name] : null;
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error;
      return null;
    }
  }));
  throwIfAborted(signal);
  for (const entry of entries) {
    if (entry) names[entry[0]] = entry[1];
  }
  return names;
}

export function stationNameMap(stations) {
  return Object.fromEntries((stations ?? []).map((station) => [String(station.id), station.name]));
}

export function vehicleNameMap(vehicles) {
  return Object.fromEntries((vehicles ?? []).map((vehicle) => [String(vehicle.id), vehicle.name]));
}

export function filterStationsByQuickFilter(stations, quick) {
  return (stations ?? []).filter(stationFilterPredicate({ quick }));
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

// Client-side application of the filter model: predicate first, then
// nearest-sort only when the filter asks for it AND a reference point
// exists (stations without coordinates sort last via sortStationsByDistance).
export function applyStationFilter(stations, filter, reference) {
  const normalized = normalizeStationFilter(filter);
  const filtered = (stations ?? []).filter(stationFilterPredicate(normalized));
  return normalized.sortNearest && reference
    ? sortStationsByDistance(filtered, reference)
    : filtered;
}

export function searchStationsByText(stations, query) {
  const term = normalizeText(query);
  if (!term) return [];
  return (stations ?? []).filter((station) => (
    normalizeText(`${station.name || ''} ${station.address || ''}`).includes(term)
  ));
}

// Price range of the first-30-minutes block across AVAILABLE vehicles
// (falling back to all vehicles when none are available), or null when no
// usable price exists. Powers the landing hero price hint.
export function priceRangeForVehicles(vehicles) {
  const list = vehicles ?? [];
  const available = list.filter((vehicle) => vehicle.status === 'AVAILABLE');
  const pool = available.length ? available : list;
  const prices = pool.map((vehicle) => Number(vehicle.first_30_minutes_price)).filter((n) => Number.isFinite(n) && n > 0);
  if (!prices.length) return null;
  return { min: Math.min(...prices), max: Math.max(...prices) };
}
