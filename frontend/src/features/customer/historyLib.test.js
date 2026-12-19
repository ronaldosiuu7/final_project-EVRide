import { describe, expect, it } from 'vitest';
import {
  buildMonthOptions,
  csvCell,
  currentMonthValue,
  formatDuration,
  formatKm,
  isInMonth,
  monthRange,
  tripDistanceKm,
} from './historyLib.js';

describe('formatDuration', () => {
  it('formats minutes and hours in Vietnamese', () => {
    expect(formatDuration(0)).toBe('0 phút');
    expect(formatDuration(2700)).toBe('45 phút');
    expect(formatDuration(3600)).toBe('1 giờ');
    expect(formatDuration(3900)).toBe('1 giờ 5 phút');
    expect(formatDuration(7320)).toBe('2 giờ 2 phút');
  });

  it('returns null for invalid input instead of guessing', () => {
    expect(formatDuration(-1)).toBeNull();
    expect(formatDuration('x')).toBeNull();
    expect(formatDuration(undefined)).toBeNull();
  });
});

describe('tripDistanceKm / formatKm', () => {
  const stationsById = {
    1: { latitude: 10.0, longitude: 106.0 },
    2: { latitude: 10.09, longitude: 106.0 },
  };

  it('derives straight-line distance between pickup and return stations', () => {
    const rental = { pickup_station_id: 1, actual_return_station_id: 2 };
    expect(tripDistanceKm(rental, stationsById)).toBeCloseTo(10.0, 1);
    expect(tripDistanceKm({ pickup_station_id: 1 }, stationsById)).toBeNull();
    expect(tripDistanceKm(null, stationsById)).toBeNull();
  });

  it('formats km with comma decimal, dash when unknown', () => {
    expect(formatKm(1.25)).toBe('1,3 km');
    expect(formatKm(null)).toBe('—');
    expect(formatKm(Number.NaN)).toBe('—');
  });
});

describe('month helpers', () => {
  const now = new Date(2026, 11, 13); // Dec 2026 (local)

  it('builds all-time plus the last 12 months ending at the current month', () => {
    const options = buildMonthOptions(now);
    expect(options).toHaveLength(13);
    expect(options[0]).toEqual({ value: 'all', label: 'Tất cả thời gian' });
    expect(options[1]).toEqual({ value: '2026-12', label: 'Tháng 12/2026' });
    expect(options[12].value).toBe('2026-01');
    expect(currentMonthValue(now)).toBe('2026-12');
  });

  it('maps a month value to a Vietnam (UTC+7) created range, empty for all', () => {
    expect(monthRange('all')).toEqual({});
    expect(monthRange('')).toEqual({});
    expect(monthRange('2026-12')).toEqual({
      created_from: '2026-11-30T17:00:00.000Z',
      created_to: '2026-12-31T17:00:00.000Z',
    });
  });

  it('checks membership by Vietnam (UTC+7) year-month', () => {
    expect(isInMonth('2026-11-30T17:00:00.000Z', '2026-12')).toBe(true);
    expect(isInMonth('2026-12-31T16:59:59.000Z', '2026-12')).toBe(true);
    expect(isInMonth('2026-12-31T17:00:00.000Z', '2026-12')).toBe(false);
    expect(isInMonth('not-a-date', '2026-12')).toBe(false);
  });
});

describe('csvCell', () => {
  it('quotes and doubles embedded quotes', () => {
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell(null)).toBe('""');
    expect(csvCell(42)).toBe('"42"');
  });
});
