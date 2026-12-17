// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/api.js', () => ({
  api: {
    getGpsLatest: vi.fn(),
    getGpsHistory: vi.fn(),
  },
}));

import { api } from '../../lib/api.js';
import { trailDistanceMeters } from '../map/mapUtils.js';
import { useLiveTelemetry } from './useLiveTelemetry.js';

const RENTAL = { id: 'r1', status: 'IN_RENT' };

describe('useLiveTelemetry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    api.getGpsLatest.mockResolvedValue({
      data: { point: { latitude: 10.01, longitude: 106.66, recorded_at: '2026-12-13T10:00:00Z' } },
      meta: {},
    });
    api.getGpsHistory.mockResolvedValue({
      data: [
        { latitude: 10.0, longitude: 106.66 },
        { latitude: 10.01, longitude: 106.66 },
      ],
      meta: {},
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fetches GPS on mount for a rolling rental', async () => {
    const { result } = renderHook(() => useLiveTelemetry(RENTAL, { fallbackPosition: [10, 106] }));
    await act(async () => {});
    expect(api.getGpsLatest).toHaveBeenCalledTimes(1);
    expect(api.getGpsHistory).toHaveBeenCalledTimes(1);
    expect(result.current.currentPosition).toEqual([10.01, 106.66]);
    expect(result.current.gpsDistanceMeters).toBeGreaterThan(1000);
  });

  it('refetches on the 15s tick instead of freezing at mount (regression)', async () => {
    renderHook(() => useLiveTelemetry(RENTAL, { fallbackPosition: [10, 106] }));
    await act(async () => {});
    expect(api.getGpsLatest).toHaveBeenCalledTimes(1);

    await act(async () => { vi.advanceTimersByTime(15000); });
    expect(api.getGpsLatest).toHaveBeenCalledTimes(2);
    expect(api.getGpsHistory).toHaveBeenCalledTimes(2);

    await act(async () => { vi.advanceTimersByTime(15000); });
    expect(api.getGpsLatest).toHaveBeenCalledTimes(3);
  });

  it('does not poll while not rolling', async () => {
    renderHook(() => useLiveTelemetry({ id: 'r2', status: 'RESERVED' }, { fallbackPosition: [10, 106] }));
    await act(async () => {});
    expect(api.getGpsLatest).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(45000); });
    expect(api.getGpsLatest).not.toHaveBeenCalled();
  });

  it('falls back to the supplied position without a GPS point', async () => {
    api.getGpsLatest.mockResolvedValue({ data: { point: null }, meta: {} });
    const { result } = renderHook(() => useLiveTelemetry(RENTAL, { fallbackPosition: [10, 106] }));
    await act(async () => {});
    expect(result.current.currentPosition).toEqual([10, 106]);
    expect(result.current.gpsPoint).toBeNull();
  });

  it('paginates the ASC GPS history past 100 points when computing distance', async () => {
    const points = Array.from({ length: 150 }, (_, index) => ({
      latitude: 10 + index * 0.001,
      longitude: 106.66,
    }));
    api.getGpsHistory.mockImplementation(async (id, query) => {
      const start = (query.page - 1) * query.page_size;
      return {
        data: points.slice(start, start + query.page_size),
        meta: { page: query.page, page_size: query.page_size, total: points.length },
      };
    });

    const { result } = renderHook(() => useLiveTelemetry(RENTAL, { fallbackPosition: [10, 106] }));
    await act(async () => {});

    expect(api.getGpsHistory).toHaveBeenCalledTimes(2);
    expect(api.getGpsHistory).toHaveBeenCalledWith(
      'r1', { page: 1, page_size: 100 }, expect.objectContaining({ signal: expect.anything() }),
    );
    expect(api.getGpsHistory).toHaveBeenCalledWith(
      'r1', { page: 2, page_size: 100 }, expect.objectContaining({ signal: expect.anything() }),
    );
    expect(result.current.gpsDistanceMeters).toBeCloseTo(trailDistanceMeters(points), 5);
    expect(result.current.gpsDistanceMeters).toBeGreaterThan(trailDistanceMeters(points.slice(0, 100)));
  });

  it('reuses an unchanged trail and includes late points inserted before the last page', async () => {
    const makePoints = (count) => Array.from({ length: count }, (_, index) => ({
      latitude: 10 + index * 0.001,
      longitude: 106.66,
    }));
    const points = makePoints(250);
    api.getGpsHistory.mockImplementation(async (id, query) => {
      const start = (query.page - 1) * query.page_size;
      return {
        data: points.slice(start, start + query.page_size),
        meta: { page: query.page, page_size: query.page_size, total: points.length },
      };
    });

    const { result } = renderHook(() => useLiveTelemetry(RENTAL, { fallbackPosition: [10, 106] }));
    await act(async () => {});
    expect(api.getGpsHistory.mock.calls.map((call) => call[1].page)).toEqual([1, 2, 3]);

    await act(async () => { vi.advanceTimersByTime(15000); });
    expect(api.getGpsHistory.mock.calls.map((call) => call[1].page)).toEqual([1, 2, 3, 1]);
    expect(result.current.gpsDistanceMeters).toBeCloseTo(trailDistanceMeters(points), 5);

    points.splice(140, 0, { latitude: 10.14, longitude: 106.67 });
    await act(async () => { vi.advanceTimersByTime(15000); });
    expect(result.current.gpsDistanceMeters).toBeCloseTo(trailDistanceMeters(points), 5);
  });

  it('stops paginating when metadata promises pages the server returns empty', async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      latitude: 10 + index * 0.001,
      longitude: 106.66,
    }));
    api.getGpsHistory.mockImplementation(async (id, query) => ({
      data: query.page === 1 ? firstPage : [],
      meta: { page: query.page, page_size: query.page_size, total: 500 },
    }));

    const { result } = renderHook(() => useLiveTelemetry(RENTAL, { fallbackPosition: [10, 106] }));
    await act(async () => {});

    expect(api.getGpsHistory).toHaveBeenCalledTimes(2);
    expect(result.current.gpsDistanceMeters).toBeCloseTo(trailDistanceMeters(firstPage), 5);
  });

  it('aborts in-flight paginated history requests on unmount', async () => {
    let page2Signal;
    let resolvePage2;
    api.getGpsHistory.mockImplementation((id, query, options) => {
      if (query.page === 1) {
        return Promise.resolve({
          data: Array.from({ length: 100 }, (_, index) => ({ latitude: 10 + index * 0.001, longitude: 106.66 })),
          meta: { page: 1, page_size: 100, total: 200 },
        });
      }
      page2Signal = options.signal;
      return new Promise((resolve) => { resolvePage2 = resolve; });
    });

    const { unmount } = renderHook(() => useLiveTelemetry(RENTAL, { fallbackPosition: [10, 106] }));
    await act(async () => {});
    expect(api.getGpsHistory).toHaveBeenCalledTimes(2);
    expect(page2Signal).toBeDefined();
    expect(page2Signal.aborted).toBe(false);

    act(() => { unmount(); });
    expect(page2Signal.aborted).toBe(true);
    await act(async () => {
      resolvePage2?.({ data: [], meta: {} });
    });
  });
});
