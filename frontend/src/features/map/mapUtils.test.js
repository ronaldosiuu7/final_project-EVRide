import { describe, expect, it } from 'vitest';
import {
  formatDistance,
  groupStationPins,
  haversine,
  pinCount,
  pinTone,
  toLatLng,
  trailDistanceMeters,
} from './mapUtils.js';

it('groups overlapping station targets and separates them after zooming in', () => {
  const stations = [{ lat: 10, lng: 10 }, { lat: 40, lng: 40 }, { lat: 54, lng: 10 }, {}];
  const project = (scale) => ([lat, lng]) => ({ x: lng * scale, y: lat * scale });
  expect(groupStationPins(stations, project(1)).map(group => group.length)).toEqual([2, 1]);
  expect(groupStationPins(stations, project(2)).map(group => group.length)).toEqual([1, 1, 1]);
});

// Characterisation tests for the shared geo helpers (6 callers, previously
// untested) and the GPS trail derivation moved here from RentalsPage.

const EQUATOR_DEGREE_METERS = (6371000 * Math.PI) / 180;

describe('toLatLng', () => {
  it('reads string latitude/longitude fields and lat/lng fallbacks', () => {
    expect(toLatLng({ latitude: '21.00', longitude: '105.80' })).toEqual([21, 105.8]);
    expect(toLatLng({ lat: 21.03, lng: 105.85 })).toEqual([21.03, 105.85]);
  });

  it('returns null for missing or non-finite coordinates', () => {
    expect(toLatLng({})).toBeNull();
    expect(toLatLng(null)).toBeNull();
    expect(toLatLng(undefined)).toBeNull();
    expect(toLatLng({ latitude: 'x', longitude: 105.8 })).toBeNull();
  });
});

describe('haversine', () => {
  it('is zero for identical points and one equator degree per degree step', () => {
    expect(haversine([21.03, 105.85], [21.03, 105.85])).toBe(0);
    expect(haversine([0, 0], [0, 1])).toBeCloseTo(EQUATOR_DEGREE_METERS, 6);
    expect(haversine([0, 1], [0, 0])).toBeCloseTo(EQUATOR_DEGREE_METERS, 6);
  });

  it('returns null when either point is missing', () => {
    expect(haversine(null, [0, 0])).toBeNull();
    expect(haversine([0, 0], null)).toBeNull();
    expect(haversine(undefined, undefined)).toBeNull();
  });
});

describe('formatDistance', () => {
  it('formats metres rounded below 1 km and one-decimal km above', () => {
    expect(formatDistance(0)).toBe('0 m');
    expect(formatDistance(999.4)).toBe('999 m');
    expect(formatDistance(1000)).toBe('1.0 km');
    expect(formatDistance(1500)).toBe('1.5 km');
  });

  it('returns null for null/undefined/non-finite input', () => {
    expect(formatDistance(null)).toBeNull();
    expect(formatDistance(undefined)).toBeNull();
    expect(formatDistance(Number.NaN)).toBeNull();
    expect(formatDistance(Infinity)).toBeNull();
  });
});

describe('pinCount / pinTone', () => {
  const station = { available_spaces: 5, available_vehicle_count: 2 };

  it('counts return spaces in return mode and vehicles otherwise', () => {
    expect(pinCount(station, 'return')).toBe(5);
    expect(pinCount(station, 'pickup')).toBe(2);
    expect(pinCount(station, undefined)).toBe(2);
    expect(pinCount(null, 'return')).toBe(0);
    expect(pinCount({}, 'return')).toBe(0);
  });

  it('tones by count: >=3 high, >=1 medium, else low', () => {
    expect(pinTone(station, 'return')).toBe('high');
    expect(pinTone(station, 'pickup')).toBe('medium');
    expect(pinTone({ available_spaces: 0 }, 'return')).toBe('low');
    expect(pinTone(null, 'return')).toBe('low');
  });
});

describe('trailDistanceMeters', () => {
  const pt = (lng) => ({ latitude: 0, longitude: lng });

  it('returns null until at least one step exists', () => {
    expect(trailDistanceMeters([])).toBeNull();
    expect(trailDistanceMeters(undefined)).toBeNull();
    expect(trailDistanceMeters({})).toBeNull();
    expect(trailDistanceMeters([pt(0)])).toBeNull();
    expect(trailDistanceMeters([{ latitude: 'x', longitude: 0 }, pt(1)])).toBeNull();
  });

  it('sums consecutive steps in array order and coerces string coordinates', () => {
    expect(trailDistanceMeters([pt(0), pt(1)])).toBeCloseTo(EQUATOR_DEGREE_METERS, 6);
    expect(trailDistanceMeters([
      { latitude: '0', longitude: '0' },
      { latitude: '0', longitude: '1' },
      { latitude: '0', longitude: '2' },
    ])).toBeCloseTo(2 * EQUATOR_DEGREE_METERS, 6);
    // Array order, never sorted: 2° back then 1° forward totals 3°.
    expect(trailDistanceMeters([pt(2), pt(0), pt(1)])).toBeCloseTo(3 * EQUATOR_DEGREE_METERS, 6);
  });

  it('skips invalid points without breaking the chain', () => {
    expect(trailDistanceMeters([pt(0), { latitude: 'bad', longitude: 0 }, null, pt(1)]))
      .toBeCloseTo(EQUATOR_DEGREE_METERS, 6);
    expect(trailDistanceMeters([{ latitude: 'bad', longitude: 'bad' }, { latitude: null, longitude: null }]))
      .toBeNull();
  });
});
