import { api } from '../../lib/api.js';
import { abortError, throwIfAborted } from '../../lib/fetchHelpers.js';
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

// One station filter model — booleans only:
// { hasAvailableVehicles, hasReturnSpace, sortNearest }. The two booleans
// are independent and combine (server ANDs them); surfaces with
// single-select UI (map quick chips) translate their chip to this shape
// at their own edge. Unknown keys are ignored.
export function normalizeStationFilter(filter) {
  const input = filter && typeof filter === 'object' ? filter : {};
  return {
    hasAvailableVehicles: Boolean(input.hasAvailableVehicles),
    hasReturnSpace: Boolean(input.hasReturnSpace),
    sortNearest: Boolean(input.sortNearest),
  };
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
// (20 per page); callers with another intent pass pageSize explicitly and
// availability intent as the boolean `filter` model.
export async function fetchStationPage({
  q = '',
  filter,
  page = 1,
  pageSize = 20,
  signal,
} = {}) {
  const result = await api.listStations({
    q: q || undefined,
    ...stationFilterToQueryParams(filter),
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

// Paging policy owned here: sweep pages of FETCH_ALL_PAGE_SIZE until the
// envelope says complete. Backend list meta is { page, page_size, total }
// (make_list_response) — there is no total_pages field — so completion is
// collected >= meta.total. Fallback when meta.total is absent (envelope
// without meta): a short page (< page_size items) ends the sweep.
// An empty page also breaks the loop so an inconsistent total cannot spin.
async function fetchAllPages(listPage, { signal } = {}) {
  throwIfAborted(signal);
  const first = await listPage({ page: 1, pageSize: FETCH_ALL_PAGE_SIZE, signal });
  throwIfAborted(signal);
  const firstItems = Array.isArray(first.data) ? first.data : [];
  if (firstItems.length === 0) return [];
  const meta = first.meta || {};
  const hasTotal = meta.total !== undefined && meta.total !== null && Number.isFinite(Number(meta.total));
  if (!hasTotal) {
    // No total to fan out against: a short page ends the sweep, sequentially.
    const all = [...firstItems];
    const pageSize = Number(meta.page_size ?? meta.pageSize) || FETCH_ALL_PAGE_SIZE;
    if (firstItems.length < pageSize) return all;
    for (let page = 2; ; page += 1) {
      throwIfAborted(signal);
      const result = await listPage({ page, pageSize: FETCH_ALL_PAGE_SIZE, signal });
      throwIfAborted(signal);
      const items = Array.isArray(result.data) ? result.data : [];
      all.push(...items);
      if (items.length < pageSize) break;
    }
    return all;
  }
  // Page 1's meta.total makes pages 2..N fully independent: fan them out in
  // parallel (Promise.all preserves page order regardless of settle order).
  const total = Number(meta.total);
  const totalPages = Math.max(1, Math.ceil(total / FETCH_ALL_PAGE_SIZE));
  if (totalPages === 1) return firstItems;
  const rest = await Promise.all(
    Array.from({ length: totalPages - 1 }, (_, index) => {
      const page = index + 2;
      return listPage({ page, pageSize: FETCH_ALL_PAGE_SIZE, signal })
        .then((result) => (Array.isArray(result.data) ? result.data : []));
    }),
  );
  throwIfAborted(signal);
  return [firstItems, ...rest].flat();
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
// The shared sweep runs on an internal controller that aborts only when
// the last participant's signal aborts (refcount).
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
// `known` (optional): stations the caller already swept, as a station
// array or a name map. When given, the full sweep is skipped entirely and
// only ids the caller does not already know resolve via per-id GETs —
// callers that already hold the catalog never pay a second sweep.
export async function resolveStationNames(ids, { signal, known } = {}) {
  const wanted = [...new Set((ids ?? []).filter((id) => id !== null && id !== undefined && id !== '').map(String))];
  if (!wanted.length) return {};
  throwIfAborted(signal);
  const names = {};
  let missing = wanted;
  if (known != null) {
    const byId = Array.isArray(known) ? stationNameMap(known) : known;
    for (const id of wanted) {
      if (byId[id]) names[id] = byId[id];
    }
    missing = wanted.filter((id) => !names[id]);
  } else {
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

// String-compared station lookup shared by every selected-station surface
// (ids arrive mixed string/number across URL, props and catalog payloads).
export function findStationById(stations, id) {
  if (id === null || id === undefined || id === '') return null;
  return (stations ?? []).find((station) => String(station?.id) === String(id)) || null;
}

export function stationNameMap(stations) {
  return Object.fromEntries((stations ?? []).map((station) => [String(station.id), station.name]));
}

export function vehicleNameMap(vehicles) {
  return Object.fromEntries((vehicles ?? []).map((vehicle) => [String(vehicle.id), vehicle.name]));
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

export function filterCatalog(stations, vehicles, search) {
  const term = normalizeText(search);
  if (!term) return { stations, vehicles, target: 'stations' };
  const direct = searchStationsByText(stations, term);
  const ids = new Set(direct.map(station => String(station.id)));
  const code = term.replaceAll(' ', '');
  const results = vehicles.filter(vehicle =>
    ids.has(String(vehicle.current_station_id)) ||
    normalizeText(vehicle.name).replaceAll(' ', '').includes(code) ||
    normalizeText(vehicle.model).includes(term)
  );
  // A matching vehicle adds its station, without adding the station's other vehicles.
  for (const vehicle of results) ids.add(String(vehicle.current_station_id));
  return {
    stations: stations.filter(station => ids.has(String(station.id))),
    vehicles: results,
    target: direct.length || !results.length ? 'stations' : 'vehicles',
  };
}
