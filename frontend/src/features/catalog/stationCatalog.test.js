import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, setTransportForTests } from '../../lib/api.js';
import {
  directionsUrlForStation,
  fetchAllStations,
  fetchAllVehicles,
  fetchStationById,
  fetchStationPage,
  fetchVehiclesForStation,
  filterStationsByQuickFilter,
  labelForVehicleStatus,
  normalizeText,
  photoForStation,
  photoForVehicle,
  resolveStationNames,
  searchStationsByText,
  sortStationsByDistance,
  stationNameMap,
  vehicleNameMap,
  VEHICLE_STATUS_LABELS,
} from './stationCatalog.js';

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

  it('fetchAllStations returns items with the internal pageSize 100', async () => {
    handler = () => ({ status: 200, body: { data: [{ id: '7' }], meta: { total: 1, page: 1, page_size: 100 } } });
    await expect(fetchAllStations()).resolves.toEqual([{ id: '7' }]);
    expect(calls.at(-1).url).toContain('page_size=100');
  });

  it('fetchStationById unwraps the station object', async () => {
    handler = (url) => {
      expect(url).toContain('/stations/s1');
      return { status: 200, body: { data: { id: 's1', name: 'Station One' } } };
    };
    await expect(fetchStationById('s1')).resolves.toEqual({ id: 's1', name: 'Station One' });
  });

  it('fetchAllVehicles returns the vehicle array with the internal pageSize 100', async () => {
    handler = () => ({ status: 200, body: { data: [{ id: 'v7', name: 'Xe máy điện' }], meta: { total: 1, page: 1, page_size: 100 } } });
    await expect(fetchAllVehicles()).resolves.toEqual([{ id: 'v7', name: 'Xe máy điện' }]);
    expect(calls.at(-1).url).toContain('/vehicles');
    expect(calls.at(-1).url).toContain('page_size=100');
    expect(vehicleNameMap([{ id: 7, name: 'Xe máy điện' }])).toEqual({ 7: 'Xe máy điện' });
    expect(vehicleNameMap(undefined)).toEqual({});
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
    handler = (url) => {
      if (url.includes('/stations/1')) return { status: 200, body: { data: { id: '1', name: 'One' } } };
      if (url.includes('/stations/2')) return { status: 500, body: { error: { code: 'SERVER_ERROR', message: 'boom' } } };
      if (url.includes('/stations/3')) return { status: 200, body: { data: { id: '3', name: 'Three' } } };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'no' } } };
    };
    await expect(resolveStationNames(['1', '2', '3'])).resolves.toEqual({ 1: 'One', 3: 'Three' });
    await expect(resolveStationNames([])).resolves.toEqual({});
  });
});
