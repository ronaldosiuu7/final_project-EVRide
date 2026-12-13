import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, setTransportForTests } from '../../lib/api.js';
import {
  applyStationFilter,
  directionsUrlForStation,
  fetchAllStations,
  fetchAllVehicles,
  fetchStationById,
  fetchStationPage,
  fetchVehiclesForStation,
  filterStationsByQuickFilter,
  normalizeStationFilter,
  normalizeText,
  photoForStation,
  photoForVehicle,
  priceRangeForVehicles,
  quickForStationFilter,
  resolveStationNames,
  searchStationsByText,
  sortStationsByDistance,
  stationFilterForQuick,
  stationFilterPredicate,
  stationFilterToQueryParams,
  stationNameMap,
  vehicleNameMap,
} from './stationCatalog.js';
import { labelForVehicleStatus, VEHICLE_STATUS_LABELS } from '../../lib/statusVocabulary.js';

// In-memory transport adapter: stands in for the HTTP adapter at the seam.
const calls = [];
let handler = () => ({ status: 200, body: { data: null } });

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

let restoreTransport;

beforeAll(async () => {
  restoreTransport = setTransportForTests(async (url, init) => {
    calls.push({ url, init });
    return json(...Object.values(handler(url, init)));
  });
  handler = (url) => {
    if (url.includes('/auth/login')) {
      return { status: 200, body: { data: { access_token: 'tok', session_id: 's1', user: { id: '1', role: 'CUSTOMER' } } } };
    }
    if (url.includes('/users/me')) {
      return { status: 200, body: { data: { id: '1', role: 'CUSTOMER' } } };
    }
    return { status: 200, body: { data: null } };
  };
  await api.login({ email: 'a@b.c', password: 'secret' });
  calls.length = 0;
});

afterAll(() => restoreTransport());

describe('normalizeText', () => {
  it('strips diacritics including đ/Đ', () => {
    expect(normalizeText('Đống Đa')).toBe('dong da');
    expect(normalizeText('TRẠM Hoàn Kiếm')).toBe('tram hoan kiem');
  });

  it('folds hyphens/underscores to spaces and trims', () => {
    expect(normalizeText('  hoan-kiem_lake ')).toBe('hoan kiem lake');
  });

  it('maps missing values to empty string', () => {
    expect(normalizeText(undefined)).toBe('');
    expect(normalizeText(null)).toBe('');
    expect(normalizeText('')).toBe('');
  });
});

describe('vehicle status labels', () => {
  it('owns the six vehicle statuses', () => {
    expect(VEHICLE_STATUS_LABELS).toEqual({
      AVAILABLE: 'Sẵn sàng',
      RESERVED: 'Đã giữ xe',
      IN_RENT: 'Đang thuê',
      RETURN_PENDING: 'Chờ trả xe',
      MAINTENANCE: 'Đang bảo trì',
      INCIDENT_PENDING: 'Sự cố chờ xử lý',
    });
  });

  it('falls back to the raw status, then empty', () => {
    expect(labelForVehicleStatus('RETURN_PENDING')).toBe('Chờ trả xe');
    expect(labelForVehicleStatus('SOME_FUTURE_STATUS')).toBe('SOME_FUTURE_STATUS');
    expect(labelForVehicleStatus(undefined)).toBe('');
  });
});

describe('directionsUrlForStation', () => {
  it('builds the Google Maps URL from string coordinates', () => {
    expect(directionsUrlForStation({ latitude: '21.0285', longitude: '105.8542' }))
      .toBe('https://www.google.com/maps/dir/?api=1&destination=21.0285,105.8542');
  });

  it('accepts lat/lng aliases and returns null without coordinates', () => {
    expect(directionsUrlForStation({ lat: 21, lng: 105 }))
      .toBe('https://www.google.com/maps/dir/?api=1&destination=21,105');
    expect(directionsUrlForStation({ name: 'No coords' })).toBeNull();
    expect(directionsUrlForStation(null)).toBeNull();
  });
});

describe('photos', () => {
  it('matches station photos by normalized name keyword', () => {
    expect(photoForStation({ id: 'x', name: 'Trạm Hoàn Kiếm' })).toBe('/images/stations/station-1.jpg');
    expect(photoForStation({ id: 'x', name: 'My Dinh' })).toBe('/images/stations/station-7.jpg');
  });

  it('hashes station id when no keyword matches', () => {
    expect(photoForStation({ id: '', name: 'Unknown' })).toBe('/images/stations/station-1.jpg');
    expect(photoForStation(undefined)).toBe('/images/stations/station-1.jpg');
  });

  it('picks vehicle photos by model family', () => {
    expect(photoForVehicle({ id: '', model_code: 'CITY-1' })).toBe('/images/vehicles/city-1.jpg');
    expect(photoForVehicle({ id: '', model_code: 'LONG-RANGE' })).toBe('/images/vehicles/long-range-1.jpg');
    expect(photoForVehicle({ id: '', model: 'Other' })).toBe('/images/vehicles/city-1.jpg');
  });
});

describe('pure station list operations', () => {
  const stations = [
    { id: 1, name: 'Trạm Đống Đa', address: 'Quận Đống Đa', available_vehicle_count: 2, available_spaces: 0, latitude: '21.00', longitude: '105.80' },
    { id: 2, name: 'Trạm Cầu Giấy', address: 'Quận Cầu Giấy', available_vehicle_count: 0, available_spaces: 3, latitude: '21.03', longitude: '105.85' },
    { id: 3, name: 'Trạm Không Tọa Độ', address: 'Unknown', available_vehicle_count: 1, available_spaces: 1 },
  ];

  it('filters by quick filter', () => {
    expect(filterStationsByQuickFilter(stations, 'all')).toHaveLength(3);
    expect(filterStationsByQuickFilter(stations, 'available').map((s) => s.id)).toEqual([1, 3]);
    expect(filterStationsByQuickFilter(stations, 'return').map((s) => s.id)).toEqual([2, 3]);
  });

  it('sorts nearest first, no-coordinate stations last, without mutating input', () => {
    const sorted = sortStationsByDistance(stations, [21.03, 105.85]);
    expect(sorted.map((s) => s.id)).toEqual([2, 1, 3]);
    expect(stations.map((s) => s.id)).toEqual([1, 2, 3]);
    expect(sortStationsByDistance(stations, null).map((s) => s.id)).toEqual([1, 2, 3]);
  });

  it('searches by normalized text across name and address', () => {
    expect(searchStationsByText(stations, 'dong da').map((s) => s.id)).toEqual([1]);
    expect(searchStationsByText(stations, 'CẦU-GIẤY').map((s) => s.id)).toEqual([2]);
    expect(searchStationsByText(stations, '')).toEqual([]);
    expect(searchStationsByText(stations, 'khong toa').map((s) => s.id)).toEqual([3]);
  });

  it('builds a string-keyed name map', () => {
    expect(stationNameMap(stations)).toEqual({
      1: 'Trạm Đống Đa',
      2: 'Trạm Cầu Giấy',
      3: 'Trạm Không Tọa Độ',
    });
    expect(stationNameMap(undefined)).toEqual({});
  });
});

describe('station filter model', () => {
  const stations = [
    { id: 1, available_vehicle_count: 2, available_spaces: 0, latitude: '21.00', longitude: '105.80' },
    { id: 2, available_vehicle_count: 0, available_spaces: 3, latitude: '21.03', longitude: '105.85' },
    { id: 3, available_vehicle_count: 1, available_spaces: 1 },
    { id: 4, available_vehicle_count: 0, available_spaces: 0, latitude: '21.01', longitude: '105.82' },
  ];

  it('normalizes canonical, snake_case, and quick vocabularies to one shape', () => {
    const none = { hasAvailableVehicles: false, hasReturnSpace: false, sortNearest: false };
    expect(normalizeStationFilter()).toEqual(none);
    expect(normalizeStationFilter(null)).toEqual(none);
    expect(normalizeStationFilter({})).toEqual(none);
    expect(normalizeStationFilter({ quick: 'all' })).toEqual(none);
    expect(normalizeStationFilter({ quick: 'bogus' })).toEqual(none);
    expect(normalizeStationFilter({ quick: 'available', sortNearest: true }))
      .toEqual({ hasAvailableVehicles: true, hasReturnSpace: false, sortNearest: true });
    expect(normalizeStationFilter({ quick: 'return' }))
      .toEqual({ hasAvailableVehicles: false, hasReturnSpace: true, sortNearest: false });
    expect(normalizeStationFilter({ has_available_vehicles: true, has_return_space: true }))
      .toEqual({ hasAvailableVehicles: true, hasReturnSpace: true, sortNearest: false });
    expect(normalizeStationFilter({ hasAvailableVehicles: true }))
      .toEqual({ hasAvailableVehicles: true, hasReturnSpace: false, sortNearest: false });
  });

  it('explicit booleans win over quick when both are present', () => {
    expect(normalizeStationFilter({ quick: 'return', hasAvailableVehicles: true, hasReturnSpace: false }))
      .toEqual({ hasAvailableVehicles: true, hasReturnSpace: false, sortNearest: false });
  });

  it('quick adapters round-trip, with both-booleans unrepresentable as quick', () => {
    expect(stationFilterForQuick('available')).toEqual({ hasAvailableVehicles: true, hasReturnSpace: false, sortNearest: false });
    expect(stationFilterForQuick('return', { sortNearest: true })).toEqual({ hasAvailableVehicles: false, hasReturnSpace: true, sortNearest: true });
    expect(quickForStationFilter({ quick: 'available' })).toBe('available');
    expect(quickForStationFilter({ hasReturnSpace: true })).toBe('return');
    expect(quickForStationFilter({})).toBe('all');
    expect(quickForStationFilter({ hasAvailableVehicles: true, hasReturnSpace: true })).toBeNull();
  });

  it('maps quick modes and boolean pairs to server query params', () => {
    expect(stationFilterToQueryParams({ quick: 'available' })).toEqual({ has_available_vehicles: true, has_return_space: undefined });
    expect(stationFilterToQueryParams({ quick: 'return' })).toEqual({ has_available_vehicles: undefined, has_return_space: true });
    expect(stationFilterToQueryParams({ hasAvailableVehicles: true, hasReturnSpace: true }))
      .toEqual({ has_available_vehicles: true, has_return_space: true });
    expect(stationFilterToQueryParams({ quick: 'all' })).toEqual({ has_available_vehicles: undefined, has_return_space: undefined });
  });

  it('predicate matches the legacy quick filter and ANDs combined booleans', () => {
    const ids = (list) => list.map((s) => s.id);
    for (const quick of ['all', 'available', 'return', 'bogus']) {
      expect(ids(stations.filter(stationFilterPredicate({ quick }))))
        .toEqual(ids(filterStationsByQuickFilter(stations, quick)));
    }
    expect(ids(stations.filter(stationFilterPredicate({ hasAvailableVehicles: true, hasReturnSpace: true })))).toEqual([3]);
    expect(ids(stations.filter(stationFilterPredicate({ has_available_vehicles: true })))).toEqual([1, 3]);
  });

  it('applyStationFilter passthroughs nearest-sort only with sortNearest and a reference', () => {
    const ids = (list) => list.map((s) => s.id);
    // No reference: original order, even when sortNearest is on.
    expect(ids(applyStationFilter(stations, { quick: 'available', sortNearest: true }, null))).toEqual([1, 3]);
    // sortNearest off: filtered order preserved.
    expect(ids(applyStationFilter(stations, { quick: 'available' }, [21.03, 105.85]))).toEqual([1, 3]);
    // sortNearest on with reference: nearest first, no-coordinate station (3) last.
    expect(ids(applyStationFilter(stations, { sortNearest: true }, [21.03, 105.85]))).toEqual([2, 4, 1, 3]);
  });
});

describe('fetch intents', () => {
  it('fetchStationPage sends filters with pageSize 20 by default and returns the envelope', async () => {
    handler = () => ({ status: 200, body: { data: [{ id: '1' }], meta: { total: 45, page: 1, page_size: 20 } } });
    const page = await fetchStationPage({ q: 'hoan kiem', hasAvailableVehicles: true, hasReturnSpace: true });
    expect(page.data).toEqual([{ id: '1' }]);
    expect(page.meta).toMatchObject({ total: 45, page: 1, pageSize: 20, totalPages: 3 });
    const url = calls.at(-1).url;
    expect(url).toContain('page_size=20');
    expect(url).toContain('has_available_vehicles=true');
    expect(url).toContain('has_return_space=true');
    expect(url.replace(/\+/g, ' ')).toContain('q=hoan kiem');
  });

  it('fetchStationPage honors an explicit pageSize and omits empty filters', async () => {
    handler = () => ({ status: 200, body: { data: [], meta: { total: 0, page: 1, page_size: 100 } } });
    await fetchStationPage({ pageSize: 100 });
    const url = calls.at(-1).url;
    expect(url).toContain('page_size=100');
    expect(url).not.toContain('has_available_vehicles');
    expect(url).not.toContain('has_return_space');
  });

  it('fetchStationPage accepts a filter-model object (quick vocabulary)', async () => {
    handler = () => ({ status: 200, body: { data: [], meta: { total: 0, page: 1, page_size: 20 } } });
    await fetchStationPage({ filter: { quick: 'available', sortNearest: true } });
    const url = calls.at(-1).url;
    expect(url).toContain('has_available_vehicles=true');
    expect(url).not.toContain('has_return_space');
  });

  it('fetchAllStations returns items with the internal pageSize 100', async () => {
    const before = calls.length;
    handler = () => ({ status: 200, body: { data: [{ id: '7' }], meta: { total: 1, page: 1, page_size: 100 } } });
    await expect(fetchAllStations()).resolves.toEqual([{ id: '7' }]);
    expect(calls.at(-1).url).toContain('page_size=100');
    expect(calls.slice(before)).toHaveLength(1);
  });

  it('fetchStationById unwraps the station object', async () => {
    handler = (url) => {
      expect(url).toContain('/stations/s1');
      return { status: 200, body: { data: { id: 's1', name: 'Station One' } } };
    };
    await expect(fetchStationById('s1')).resolves.toEqual({ id: 's1', name: 'Station One' });
  });

  it('fetchAllVehicles returns the vehicle array with the internal pageSize 100', async () => {
    const before = calls.length;
    handler = () => ({ status: 200, body: { data: [{ id: 'v7', name: 'Xe máy điện' }], meta: { total: 1, page: 1, page_size: 100 } } });
    await expect(fetchAllVehicles()).resolves.toEqual([{ id: 'v7', name: 'Xe máy điện' }]);
    expect(calls.at(-1).url).toContain('/vehicles');
    expect(calls.at(-1).url).toContain('page_size=100');
    expect(calls.slice(before)).toHaveLength(1);
    expect(vehicleNameMap([{ id: 7, name: 'Xe máy điện' }])).toEqual({ 7: 'Xe máy điện' });
    expect(vehicleNameMap(undefined)).toEqual({});
  });

  it('fetchAllStations sweeps pages until meta.total is collected, using one shared internal signal on every page', async () => {
    const before = calls.length;
    const controller = new AbortController();
    handler = (url) => {
      const page = Number(new URL(url).searchParams.get('page'));
      const all = Array.from({ length: 250 }, (_, i) => ({ id: String(i + 1) }));
      return { status: 200, body: { data: all.slice((page - 1) * 100, page * 100), meta: { total: 250, page, page_size: 100 } } };
    };
    const result = await fetchAllStations({ signal: controller.signal });
    expect(result).toHaveLength(250);
    expect(result[0]).toEqual({ id: '1' });
    expect(result.at(-1)).toEqual({ id: '250' });
    const pageCalls = calls.slice(before);
    expect(pageCalls.map((c) => new URL(c.url).searchParams.get('page'))).toEqual(['1', '2', '3']);
    expect(pageCalls.every((c) => c.url.includes('page_size=100'))).toBe(true);
    // Deduped sweeps run on a shared internal signal (refcounted across
    // callers, see sharedFetchAll), not on any one caller's signal.
    expect(pageCalls[0].init.signal).toBeDefined();
    expect(pageCalls.every((c) => c.init.signal === pageCalls[0].init.signal)).toBe(true);
    expect(pageCalls[0].init.signal).not.toBe(controller.signal);
  });

  it('fetchAllVehicles sweeps a second page when total exceeds the first', async () => {
    const before = calls.length;
    handler = (url) => {
      const page = Number(new URL(url).searchParams.get('page'));
      const all = Array.from({ length: 150 }, (_, i) => ({ id: `v${i + 1}` }));
      return { status: 200, body: { data: all.slice((page - 1) * 100, page * 100), meta: { total: 150, page, page_size: 100 } } };
    };
    const result = await fetchAllVehicles();
    expect(result).toHaveLength(150);
    expect(result.at(-1)).toEqual({ id: 'v150' });
    expect(calls.slice(before).map((c) => new URL(c.url).searchParams.get('page'))).toEqual(['1', '2']);
  });

  it('fetchAllStations falls back to a short page when meta.total is absent', async () => {
    const before = calls.length;
    handler = (url) => {
      const page = Number(new URL(url).searchParams.get('page'));
      const data = page === 1
        ? Array.from({ length: 100 }, (_, i) => ({ id: String(i + 1) }))
        : [{ id: '101' }, { id: '102' }];
      return { status: 200, body: { data } };
    };
    const result = await fetchAllStations();
    expect(result).toHaveLength(102);
    expect(calls.slice(before).map((c) => new URL(c.url).searchParams.get('page'))).toEqual(['1', '2']);
  });

  it('fetchAllStations returns [] for an empty list in one request', async () => {
    const before = calls.length;
    handler = () => ({ status: 200, body: { data: [], meta: { total: 0, page: 1, page_size: 100 } } });
    await expect(fetchAllStations()).resolves.toEqual([]);
    expect(calls.slice(before)).toHaveLength(1);
  });

  it('fetchAllStations abort mid-loop rejects and makes no further page requests', async () => {
    const before = calls.length;
    const controller = new AbortController();
    handler = (url) => {
      const page = Number(new URL(url).searchParams.get('page'));
      if (page === 1) controller.abort();
      const data = Array.from({ length: 100 }, (_, i) => ({ id: String(i + 1) }));
      return { status: 200, body: { data, meta: { total: 250, page, page_size: 100 } } };
    };
    await expect(fetchAllStations({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls.slice(before)).toHaveLength(1);
  });

  it('fetchAllVehicles with a pre-aborted signal makes no request', async () => {
    const before = calls.length;
    const controller = new AbortController();
    controller.abort();
    handler = () => ({ status: 200, body: { data: [], meta: { total: 0, page: 1, page_size: 100 } } });
    await expect(fetchAllVehicles({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls.slice(before)).toHaveLength(0);
  });

  it('concurrent fetchAllStations calls share one underlying page sequence', async () => {
    const before = calls.length;
    handler = (url) => {
      const page = Number(new URL(url).searchParams.get('page'));
      const all = Array.from({ length: 150 }, (_, i) => ({ id: String(i + 1) }));
      return { status: 200, body: { data: all.slice((page - 1) * 100, page * 100), meta: { total: 150, page, page_size: 100 } } };
    };
    const [first, second] = await Promise.all([fetchAllStations(), fetchAllStations()]);
    expect(first).toHaveLength(150);
    expect(second).toEqual(first);
    // Per-caller copies: distinct arrays, equal contents.
    expect(second).not.toBe(first);
    const pageCalls = calls.slice(before);
    expect(pageCalls.map((c) => new URL(c.url).searchParams.get('page'))).toEqual(['1', '2']);
    expect(pageCalls.every((c) => c.init.signal === pageCalls[0].init.signal)).toBe(true);
  });

  it('sequential fetchAllStations calls refetch (no long-lived cache)', async () => {
    const before = calls.length;
    handler = () => ({ status: 200, body: { data: [{ id: '7' }], meta: { total: 1, page: 1, page_size: 100 } } });
    await expect(fetchAllStations()).resolves.toEqual([{ id: '7' }]);
    await expect(fetchAllStations()).resolves.toEqual([{ id: '7' }]);
    expect(calls.slice(before)).toHaveLength(2);
  });

  it('stations and vehicles sweeps do not dedupe against each other', async () => {
    const before = calls.length;
    handler = (url) => (url.includes('/vehicles')
      ? { status: 200, body: { data: [{ id: 'v1' }], meta: { total: 1, page: 1, page_size: 100 } } }
      : { status: 200, body: { data: [{ id: 's1' }], meta: { total: 1, page: 1, page_size: 100 } } });
    const [stations, vehicles] = await Promise.all([fetchAllStations(), fetchAllVehicles()]);
    expect(stations).toEqual([{ id: 's1' }]);
    expect(vehicles).toEqual([{ id: 'v1' }]);
    const requests = calls.slice(before);
    expect(requests).toHaveLength(2);
    expect(requests.filter((c) => c.url.includes('/stations?'))).toHaveLength(1);
    expect(requests.filter((c) => c.url.includes('/vehicles'))).toHaveLength(1);
  });

  it('aborting one of two concurrent callers rejects only that caller; the other completes the shared sweep', async () => {
    const before = calls.length;
    const controller = new AbortController();
    handler = (url) => {
      const page = Number(new URL(url).searchParams.get('page'));
      // Abort on page 2: by then the second caller has joined the sweep.
      if (page === 2) controller.abort();
      const all = Array.from({ length: 150 }, (_, i) => ({ id: String(i + 1) }));
      return { status: 200, body: { data: all.slice((page - 1) * 100, page * 100), meta: { total: 150, page, page_size: 100 } } };
    };
    const aborting = fetchAllStations({ signal: controller.signal });
    const surviving = fetchAllStations();
    await expect(aborting).rejects.toMatchObject({ name: 'AbortError' });
    await expect(surviving).resolves.toHaveLength(150);
    // Exactly one shared sequence (pages 1 and 2, once each).
    expect(calls.slice(before).map((c) => new URL(c.url).searchParams.get('page'))).toEqual(['1', '2']);
  });

  it('a caller joining after the sole caller aborted the shared sweep starts a fresh sweep', async () => {
    const before = calls.length;
    const controller = new AbortController();
    handler = (url) => {
      const page = Number(new URL(url).searchParams.get('page'));
      if (page === 1) controller.abort();
      const all = Array.from({ length: 150 }, (_, i) => ({ id: String(i + 1) }));
      return { status: 200, body: { data: all.slice((page - 1) * 100, page * 100), meta: { total: 150, page, page_size: 100 } } };
    };
    // The handler aborts `controller` synchronously during page 1 of the
    // first call, before the second call below runs in the same tick.
    const aborting = fetchAllStations({ signal: controller.signal });
    const fresh = fetchAllStations();
    await expect(aborting).rejects.toMatchObject({ name: 'AbortError' });
    await expect(fresh).resolves.toHaveLength(150);
    // First sweep died after page 1; the fresh sweep re-requested pages 1-2.
    expect(calls.slice(before).map((c) => new URL(c.url).searchParams.get('page'))).toEqual(['1', '1', '2']);
  });

  it('fetchVehiclesForStation returns items', async () => {
    handler = (url) => {
      expect(url).toContain('/stations/s1/vehicles');
      return { status: 200, body: { data: [{ id: 'v1' }], meta: { total: 1, page: 1, page_size: 100 } } };
    };
    await expect(fetchVehiclesForStation('s1')).resolves.toEqual([{ id: 'v1' }]);
  });

  it('propagates transport errors unchanged', async () => {
    handler = () => ({ status: 500, body: { error: { code: 'SERVER_ERROR', message: 'boom' } } });
    await expect(fetchStationById('bad')).rejects.toMatchObject({ status: 500, code: 'SERVER_ERROR' });
  });

  it('resolveStationNames omits failed ids and never rejects for them', async () => {
    const before = calls.length;
    handler = (url) => {
      if (url.includes('/stations?')) {
        return { status: 200, body: { data: [{ id: '1', name: 'One' }, { id: '3', name: 'Three' }], meta: { total: 2, page: 1, page_size: 100 } } };
      }
      if (url.includes('/stations/2')) return { status: 500, body: { error: { code: 'SERVER_ERROR', message: 'boom' } } };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'no' } } };
    };
    await expect(resolveStationNames(['1', '2', '3', '2', '1'])).resolves.toEqual({ 1: 'One', 3: 'Three' });
    await expect(resolveStationNames([])).resolves.toEqual({});
    const requests = calls.slice(before);
    // Bulk sweep covered 1 and 3; only the deduped missing id 2 got a per-id GET.
    expect(requests.filter((c) => c.url.includes('/stations?'))).toHaveLength(1);
    expect(requests.filter((c) => /\/stations\/[^/?]+/.test(c.url))).toHaveLength(1);
    expect(requests.at(-1).url).toContain('/stations/2');
  });

  it('resolveStationNames serves all ids from the bulk sweep with no per-id GETs', async () => {
    const before = calls.length;
    handler = (url) => {
      if (url.includes('/stations?')) {
        return { status: 200, body: { data: [{ id: '1', name: 'One' }, { id: '2', name: 'Two' }, { id: '3', name: 'Three' }], meta: { total: 3, page: 1, page_size: 100 } } };
      }
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'no' } } };
    };
    await expect(resolveStationNames(['1', '1', '2', '3', '3'])).resolves.toEqual({ 1: 'One', 2: 'Two', 3: 'Three' });
    const requests = calls.slice(before);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toContain('/stations?');
  });

  it('resolveStationNames falls back to deduped per-id GETs when the bulk sweep fails', async () => {
    const before = calls.length;
    handler = (url) => {
      if (url.includes('/stations?')) return { status: 500, body: { error: { code: 'SERVER_ERROR', message: 'boom' } } };
      if (url.includes('/stations/1')) return { status: 200, body: { data: { id: '1', name: 'One' } } };
      if (url.includes('/stations/2')) return { status: 500, body: { error: { code: 'SERVER_ERROR', message: 'boom' } } };
      if (url.includes('/stations/3')) return { status: 200, body: { data: { id: '3', name: 'Three' } } };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'no' } } };
    };
    await expect(resolveStationNames(['1', '2', '3', '1', '2'])).resolves.toEqual({ 1: 'One', 3: 'Three' });
    const requests = calls.slice(before);
    expect(requests.filter((c) => c.url.includes('/stations?'))).toHaveLength(1);
    expect(requests.filter((c) => /\/stations\/[^/?]+/.test(c.url))).toHaveLength(3);
  });

  it('resolveStationNames abort during the bulk sweep rejects with no per-id fallback', async () => {
    const before = calls.length;
    const controller = new AbortController();
    handler = (url) => {
      if (url.includes('/stations?')) controller.abort();
      return { status: 200, body: { data: [{ id: '1', name: 'One' }], meta: { total: 1, page: 1, page_size: 100 } } };
    };
    await expect(resolveStationNames(['1', '2'], { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    const requests = calls.slice(before);
    expect(requests.filter((c) => c.url.includes('/stations?'))).toHaveLength(1);
    expect(requests.filter((c) => /\/stations\/[^/?]+/.test(c.url))).toHaveLength(0);
  });
});

describe('priceRangeForVehicles', () => {
  it('ranges first-30 prices over AVAILABLE vehicles only', () => {
    expect(priceRangeForVehicles([
      { status: 'AVAILABLE', first_30_minutes_price: '30000.00' },
      { status: 'AVAILABLE', first_30_minutes_price: '20000.00' },
      { status: 'IN_USE', first_30_minutes_price: '10000.00' },
    ])).toEqual({ min: 20000, max: 30000 });
  });

  it('falls back to all vehicles when none are available', () => {
    expect(priceRangeForVehicles([
      { status: 'IN_USE', first_30_minutes_price: '15000.00' },
    ])).toEqual({ min: 15000, max: 15000 });
  });

  it('returns null when no usable price exists', () => {
    expect(priceRangeForVehicles([])).toBeNull();
    expect(priceRangeForVehicles(null)).toBeNull();
    expect(priceRangeForVehicles([{ status: 'AVAILABLE', first_30_minutes_price: 'x' }])).toBeNull();
  });
});
