// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MOUNT_SETTLE_MS,
  VIEWMODE_SETTLE_MS,
  scheduleFramedSettledInvalidate,
  scheduleSettledInvalidate,
} from './remeasure.js';

describe('remeasure scheduling', () => {
  const map = { invalidateSize: vi.fn() };

  beforeEach(() => {
    vi.useFakeTimers();
    map.invalidateSize.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('pins the settle constants to the values the map surfaces already used', () => {
    expect(MOUNT_SETTLE_MS).toBe(340);
    expect(VIEWMODE_SETTLE_MS).toBe(320);
  });

  it('settles exactly once at the delay, never before', () => {
    scheduleSettledInvalidate(map, MOUNT_SETTLE_MS);

    vi.advanceTimersByTime(MOUNT_SETTLE_MS - 1);
    expect(map.invalidateSize).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(map.invalidateSize).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1000);
    expect(map.invalidateSize).toHaveBeenCalledTimes(1);
  });

  it('never settles when cancelled first, and cancel is idempotent', () => {
    const cancel = scheduleSettledInvalidate(map, MOUNT_SETTLE_MS);

    cancel();
    vi.advanceTimersByTime(1000);
    expect(map.invalidateSize).not.toHaveBeenCalled();
    expect(() => cancel()).not.toThrow();
  });

  it('framed settle invalidates after the frame, then again after the delay', () => {
    scheduleFramedSettledInvalidate(map, VIEWMODE_SETTLE_MS);

    vi.advanceTimersByTime(50);
    expect(map.invalidateSize).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(400);
    expect(map.invalidateSize).toHaveBeenCalledTimes(2);
  });

  it('framed settle cancelled before the frame never invalidates', () => {
    const cancel = scheduleFramedSettledInvalidate(map, VIEWMODE_SETTLE_MS);

    cancel();
    vi.advanceTimersByTime(1000);
    expect(map.invalidateSize).not.toHaveBeenCalled();
  });

  it('framed settle cancelled between frame and settle invalidates only once', () => {
    const cancel = scheduleFramedSettledInvalidate(map, VIEWMODE_SETTLE_MS);

    vi.advanceTimersByTime(50);
    expect(map.invalidateSize).toHaveBeenCalledTimes(1);

    cancel();
    vi.advanceTimersByTime(1000);
    expect(map.invalidateSize).toHaveBeenCalledTimes(1);
    expect(() => cancel()).not.toThrow();
  });

  it('is a no-op for a null map', () => {
    const cancelSettled = scheduleSettledInvalidate(null, MOUNT_SETTLE_MS);
    const cancelFramed = scheduleFramedSettledInvalidate(null, VIEWMODE_SETTLE_MS);

    expect(() => {
      vi.advanceTimersByTime(1000);
      cancelSettled();
      cancelFramed();
    }).not.toThrow();
  });
});
