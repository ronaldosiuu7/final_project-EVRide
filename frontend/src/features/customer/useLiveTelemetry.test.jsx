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
});
