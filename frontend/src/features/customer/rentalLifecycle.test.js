// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACTIVE_RENTAL_STATUSES,
  HOLD_URGENT_THRESHOLD_MS,
  INCIDENT_RENTAL_STATUSES,
  estimateRangeKm,
  formatElapsedClock,
  formatElapsedPillClock,
  formatHoldCountdown,
  holdRemainingMs,
  isActiveRentalStatus,
  isIncidentRentalStatus,
  liveElapsedSeconds,
  messageForRentalError,
  phaseForStatus,
  RENTAL_CONFLICT_MESSAGES,
  selectActiveRental,
  stepIndexForStatus,
  useHoldCountdown,
  useLiveRideClock,
} from './rentalLifecycle.js';
import { buildQuoteBreakdown, estimateFareVnd } from '../../lib/billing.js';
import { resolveStatus } from '../../lib/statusVocabulary.js';

// Backend rental vocabulary (backend/app/models.py RentalStatus).
const BACKEND_STATUSES = [
  'RESERVED', 'IN_RENT', 'RETURN_PENDING', 'STOLEN', 'INCIDENT_PENDING',
  'CLOSED_INCIDENT', 'COMPLETED', 'CANCELLED', 'EXPIRED',
];

describe('rental status vocabulary', () => {
  it('labels and tones every backend status exactly once', () => {
    for (const status of BACKEND_STATUSES) {
      const { label, tone } = resolveStatus('rental', status);
      expect(label).toBeTruthy();
      expect(tone).toBeTruthy();
    }
  });

  it('uses the single canonical RETURN_PENDING wording', () => {
    expect(resolveStatus('rental', 'RETURN_PENDING').label).toBe('Chờ quyết toán');
  });

  it('falls back to the raw status for unknown labels and neutral for tones', () => {
    expect(resolveStatus('rental', 'WHATEVER')).toEqual({ label: 'WHATEVER', tone: 'neutral' });
    expect(resolveStatus('rental', 'STOLEN').tone).toBe('danger');
  });
});

describe('active/incident selection', () => {
  it('matches the active set and incident subset', () => {
    expect(ACTIVE_RENTAL_STATUSES).toEqual(['RESERVED', 'IN_RENT', 'RETURN_PENDING', 'STOLEN', 'INCIDENT_PENDING']);
    expect(INCIDENT_RENTAL_STATUSES).toEqual(['STOLEN', 'INCIDENT_PENDING']);
    expect(isActiveRentalStatus('IN_RENT')).toBe(true);
    expect(isActiveRentalStatus('COMPLETED')).toBe(false);
    expect(isIncidentRentalStatus('STOLEN')).toBe(true);
    expect(isIncidentRentalStatus('RESERVED')).toBe(false);
  });

  it('selects the first active rental in list order, else null', () => {
    const rentals = [
      { id: 1, status: 'COMPLETED' },
      { id: 2, status: 'IN_RENT' },
      { id: 3, status: 'RESERVED' },
    ];
    expect(selectActiveRental(rentals)).toBe(rentals[1]);
    expect(selectActiveRental([{ id: 4, status: 'CANCELLED' }])).toBeNull();
    expect(selectActiveRental([])).toBeNull();
    expect(selectActiveRental(undefined)).toBeNull();
  });
});

describe('stepIndexForStatus', () => {
  it('maps each status to the rentals stepper position', () => {
    expect(stepIndexForStatus('RESERVED')).toBe(0);
    expect(stepIndexForStatus('IN_RENT')).toBe(1);
    expect(stepIndexForStatus('STOLEN')).toBe(1);
    expect(stepIndexForStatus('INCIDENT_PENDING')).toBe(1);
    expect(stepIndexForStatus('RETURN_PENDING')).toBe(2);
    expect(stepIndexForStatus('COMPLETED')).toBe(3);
  });

  it('keeps terminal and unknown statuses at -1', () => {
    for (const status of ['CANCELLED', 'EXPIRED', 'CLOSED_INCIDENT', 'NOPE', undefined, null]) {
      expect(stepIndexForStatus(status)).toBe(-1);
    }
  });
});

describe('phaseForStatus', () => {
  it('maps every backend status to its coarse phase', () => {
    expect(phaseForStatus('RESERVED')).toBe('hold');
    expect(phaseForStatus('IN_RENT')).toBe('rolling');
    expect(phaseForStatus('RETURN_PENDING')).toBe('rolling');
    expect(phaseForStatus('STOLEN')).toBe('incident');
    expect(phaseForStatus('INCIDENT_PENDING')).toBe('incident');
    expect(phaseForStatus('COMPLETED')).toBe('completed');
    expect(phaseForStatus('CANCELLED')).toBe('closed');
    expect(phaseForStatus('EXPIRED')).toBe('closed');
    expect(phaseForStatus('CLOSED_INCIDENT')).toBe('closed');
  });

  it('keeps missing and unknown statuses idle', () => {
    for (const status of [undefined, null, '', 'NOPE']) {
      expect(phaseForStatus(status)).toBe('idle');
    }
  });
});

describe('hold countdown pure helpers', () => {
  const expiresAt = '2026-12-10T10:00:00.000Z';
  const expiresMs = Date.parse(expiresAt);

  it('computes remaining ms clamped at zero, null for invalid input', () => {
    expect(holdRemainingMs(expiresAt, expiresMs - 61000)).toBe(61000);
    expect(holdRemainingMs(expiresAt, expiresMs)).toBe(0);
    expect(holdRemainingMs(expiresAt, expiresMs + 5000)).toBe(0);
    expect(holdRemainingMs('not-a-date', expiresMs)).toBeNull();
    expect(holdRemainingMs('', expiresMs)).toBeNull();
    expect(holdRemainingMs(undefined, expiresMs)).toBeNull();
    expect(holdRemainingMs(null, expiresMs)).toBeNull();
  });

  it('formats mm:ss with padded minutes and seconds, null when invalid', () => {
    expect(formatHoldCountdown(expiresAt, expiresMs - 61000)).toBe('01:01');
    expect(formatHoldCountdown(expiresAt, expiresMs - 9000)).toBe('00:09');
    expect(formatHoldCountdown(expiresAt, expiresMs - 3600000)).toBe('60:00');
    expect(formatHoldCountdown(expiresAt, expiresMs + 1000)).toBe('00:00');
    expect(formatHoldCountdown('junk', expiresMs)).toBeNull();
  });

  it('exposes the urgent threshold both countdowns used', () => {
    expect(HOLD_URGENT_THRESHOLD_MS).toBe(300000);
  });
});

describe('useHoldCountdown', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('ticks every second, flips urgent below the threshold, and expires once', () => {
    vi.useFakeTimers();
    const base = Date.parse('2026-12-10T10:00:00.000Z');
    vi.setSystemTime(base);
    const onExpired = vi.fn();
    const expiresAt = new Date(base + 301000).toISOString();
    const { result, unmount } = renderHook(() => useHoldCountdown(expiresAt, { onExpired }));

    expect(result.current.label).toBe('05:01');
    expect(result.current.isUrgent).toBe(false);
    expect(result.current.isExpired).toBe(false);

    act(() => { vi.advanceTimersByTime(2000); });
    expect(result.current.label).toBe('04:59');
    expect(result.current.isUrgent).toBe(true);
    expect(onExpired).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(299000); });
    expect(result.current.label).toBe('00:00');
    expect(result.current.isExpired).toBe(true);
    expect(onExpired).toHaveBeenCalledTimes(1);

    act(() => { vi.advanceTimersByTime(5000); });
    expect(onExpired).toHaveBeenCalledTimes(1);

    unmount();
    act(() => { vi.advanceTimersByTime(5000); });
    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  it('resets expiry when expiresAt changes and stays null for invalid input', () => {
    vi.useFakeTimers();
    const base = Date.parse('2026-12-10T10:00:00.000Z');
    vi.setSystemTime(base);
    const onExpired = vi.fn();
    const first = new Date(base + 1000).toISOString();
    const second = new Date(base + 60000).toISOString();
    const { result, rerender, unmount } = renderHook(
      ({ expiresAt }) => useHoldCountdown(expiresAt, { onExpired }),
      { initialProps: { expiresAt: first } },
    );

    act(() => { vi.advanceTimersByTime(1000); });
    expect(onExpired).toHaveBeenCalledTimes(1);

    rerender({ expiresAt: second });
    expect(result.current.isExpired).toBe(false);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(onExpired).toHaveBeenCalledTimes(1);

    rerender({ expiresAt: 'junk' });
    expect(result.current.remainingMs).toBeNull();
    expect(result.current.label).toBeNull();
    expect(result.current.isUrgent).toBe(false);
    expect(result.current.isExpired).toBe(false);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(onExpired).toHaveBeenCalledTimes(1);

    unmount();
  });
});

describe('shared hold clock', () => {
  const base = Date.parse('2026-12-10T10:00:00.000Z');
  const mounted = [];

  const mount = (expiresAt, onExpired = vi.fn()) => {
    const hook = renderHook(() => useHoldCountdown(expiresAt, { onExpired }));
    mounted.push(hook);
    return { ...hook, onExpired };
  };

  afterEach(() => {
    while (mounted.length) mounted.pop().unmount();
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(base);
  });

  it('runs exactly one interval behind three simultaneous adapters', () => {
    const expiresAt = new Date(base + 600000).toISOString();
    mount(expiresAt);
    mount(expiresAt);
    mount(expiresAt);

    expect(vi.getTimerCount()).toBe(1);
  });

  it('runs no timer for a null target', () => {
    const hook = mount(null);

    expect(vi.getTimerCount()).toBe(0);
    act(() => { vi.advanceTimersByTime(60000); });
    expect(hook.result.current.label).toBeNull();
    expect(hook.onExpired).not.toHaveBeenCalled();
  });

  it('shows the correct remaining at mount time', () => {
    const hook = mount(new Date(base + 90000).toISOString());

    expect(hook.result.current.remainingMs).toBe(90000);
    expect(hook.result.current.label).toBe('01:30');
  });

  it('broadcasts expiry once per adapter and never refires', () => {
    const expiresAt = new Date(base + 5000).toISOString();
    const first = mount(expiresAt);
    const second = mount(expiresAt);

    act(() => { vi.advanceTimersByTime(5000); });
    expect(first.onExpired).toHaveBeenCalledTimes(1);
    expect(second.onExpired).toHaveBeenCalledTimes(1);
    expect(first.result.current.isExpired).toBe(true);

    act(() => { vi.advanceTimersByTime(5000); });
    expect(first.onExpired).toHaveBeenCalledTimes(1);
    expect(second.onExpired).toHaveBeenCalledTimes(1);
  });

  it('does not refire for a late subscriber while others remain', () => {
    const expiresAt = new Date(base + 5000).toISOString();
    const first = mount(expiresAt);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(first.onExpired).toHaveBeenCalledTimes(1);

    const late = mount(expiresAt);
    expect(late.result.current.isExpired).toBe(true);
    expect(late.onExpired).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(5000); });
    expect(late.onExpired).not.toHaveBeenCalled();
  });

  it('keeps the interval until the last adapter leaves, then forgets the fired target', () => {
    const expiresAt = new Date(base + 5000).toISOString();
    const first = mount(expiresAt);
    const second = mount(expiresAt);
    expect(vi.getTimerCount()).toBe(1);

    act(() => { first.unmount(); });
    expect(vi.getTimerCount()).toBe(1);

    act(() => { vi.advanceTimersByTime(5000); });
    expect(first.onExpired).not.toHaveBeenCalled();
    expect(second.onExpired).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    act(() => { second.unmount(); });
    const remounted = mount(expiresAt);
    expect(remounted.result.current.isExpired).toBe(true);
    expect(remounted.onExpired).toHaveBeenCalledTimes(1);
  });
});

describe('liveElapsedSeconds', () => {
  const start = '2026-12-10T10:00:00.000Z';
  const startMs = Date.parse(start);

  it('derives elapsed from a finite start, clamped at zero', () => {
    const rental = { actual_start_time: start, elapsed_seconds: 999 };
    expect(liveElapsedSeconds(rental, startMs + 65000)).toBe(65);
    expect(liveElapsedSeconds(rental, startMs - 5000)).toBe(0);
  });

  it('falls back to server elapsed_seconds without a finite start', () => {
    expect(liveElapsedSeconds({ elapsed_seconds: 42 }, startMs)).toBe(42);
    expect(liveElapsedSeconds({ actual_start_time: 'junk', elapsed_seconds: 7 }, startMs)).toBe(7);
    expect(liveElapsedSeconds({}, startMs)).toBeNull();
    expect(liveElapsedSeconds(null, startMs)).toBeNull();
    expect(liveElapsedSeconds(undefined, startMs)).toBeNull();
  });

  it('freezes RETURN_PENDING at server elapsed_seconds or return_initiated_at', () => {
    const start = '2026-12-10T10:00:00.000Z';
    const returnAt = '2026-12-10T10:05:00.000Z';
    expect(liveElapsedSeconds(
      { status: 'RETURN_PENDING', actual_start_time: start, return_initiated_at: returnAt, elapsed_seconds: 240 },
      Date.parse('2026-12-10T12:00:00.000Z'),
    )).toBe(240);
    expect(liveElapsedSeconds(
      { status: 'RETURN_PENDING', actual_start_time: start, return_initiated_at: returnAt },
      Date.parse('2026-12-10T12:00:00.000Z'),
    )).toBe(300);
    expect(liveElapsedSeconds({ status: 'RETURN_PENDING' }, startMs)).toBeNull();
  });
});

describe('useLiveRideClock', () => {
  const base = Date.parse('2026-12-10T10:00:00.000Z');
  const mounted = [];

  const mount = (rental) => {
    const hook = renderHook(({ rental: current }) => useLiveRideClock(current), { initialProps: { rental } });
    mounted.push(hook);
    return hook;
  };

  afterEach(() => {
    while (mounted.length) mounted.pop().unmount();
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(base);
  });

  it('advances elapsed every second from the ride start', () => {
    const rental = { actual_start_time: new Date(base - 60000).toISOString() };
    const hook = mount(rental);

    expect(hook.result.current).toBe(60);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(hook.result.current).toBe(62);
  });

  it('runs exactly one interval behind simultaneous subscribers', () => {
    const rental = { actual_start_time: new Date(base - 30000).toISOString() };
    const first = mount(rental);
    const second = mount(rental);

    expect(vi.getTimerCount()).toBe(1);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(first.result.current).toBe(33);
    expect(second.result.current).toBe(33);
  });

  it('returns the server fallback and runs no timer without a finite start', () => {
    const hook = mount({ elapsed_seconds: 42 });

    expect(hook.result.current).toBe(42);
    expect(vi.getTimerCount()).toBe(0);
    act(() => { vi.advanceTimersByTime(60000); });
    expect(hook.result.current).toBe(42);
  });

  it('returns null for a missing rental', () => {
    const hook = mount(null);

    expect(hook.result.current).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('freezes RETURN_PENDING duration and runs no timer', () => {
    const start = new Date(base - 600000).toISOString();
    const returnAt = new Date(base - 300000).toISOString();
    const hook = mount({ status: 'RETURN_PENDING', actual_start_time: start, return_initiated_at: returnAt });

    expect(hook.result.current).toBe(300);
    expect(vi.getTimerCount()).toBe(0);
    act(() => { vi.advanceTimersByTime(120000); });
    expect(hook.result.current).toBe(300);

    act(() => { hook.rerender({ rental: { status: 'RETURN_PENDING', actual_start_time: start, elapsed_seconds: 180 } }); });
    expect(hook.result.current).toBe(180);
    expect(vi.getTimerCount()).toBe(0);
    act(() => { vi.advanceTimersByTime(60000); });
    expect(hook.result.current).toBe(180);
  });

  it('retargets when the rental changes', () => {
    const first = { actual_start_time: new Date(base - 60000).toISOString() };
    const second = { actual_start_time: new Date(base - 10000).toISOString() };
    const hook = mount(first);

    expect(hook.result.current).toBe(60);
    act(() => { hook.rerender({ rental: second }); });
    expect(hook.result.current).toBe(10);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(hook.result.current).toBe(11);
  });

  it('drops the interval after the last subscriber unmounts', () => {
    const rental = { actual_start_time: new Date(base - 30000).toISOString() };
    const hook = mount(rental);
    expect(vi.getTimerCount()).toBe(1);

    act(() => { hook.unmount(); });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('live-trip telemetry helpers', () => {
  it('formats elapsed seconds as HH:MM:SS, null for invalid input', () => {
    expect(formatElapsedClock(0)).toBe('00:00:00');
    expect(formatElapsedClock(1458)).toBe('00:24:18');
    expect(formatElapsedClock(3661.9)).toBe('01:01:01');
    expect(formatElapsedClock(-1)).toBeNull();
    expect(formatElapsedClock(Number.NaN)).toBeNull();
    expect(formatElapsedClock(undefined)).toBeNull();
  });

  it('formats the compact pill clock: hours omitted under one hour, canonical validation', () => {
    expect(formatElapsedPillClock(0)).toBe('00:00');
    expect(formatElapsedPillClock(59)).toBe('00:59');
    expect(formatElapsedPillClock(1458)).toBe('24:18');
    expect(formatElapsedPillClock(3599)).toBe('59:59');
    expect(formatElapsedPillClock(3600)).toBe('01:00:00');
    expect(formatElapsedPillClock(3661.9)).toBe('01:01:01');
    expect(formatElapsedPillClock(-1)).toBeNull();
    expect(formatElapsedPillClock(Number.NaN)).toBeNull();
    expect(formatElapsedPillClock(undefined)).toBeNull();
    expect(formatElapsedPillClock(null)).toBeNull();
    // Seconds are never coerced, exactly as formatElapsedClock.
    expect(formatElapsedPillClock('600')).toBeNull();
    expect(formatElapsedPillClock(Infinity)).toBeNull();
  });

  it('estimates fare like the server quote: flat 30 min, extra minutes rounded up', () => {
    const pricing = { first30MinutesPrice: '30000.00', extraMinutePrice: '1000.00' };
    expect(estimateFareVnd(pricing, 0)).toBe(30000);
    expect(estimateFareVnd(pricing, 1800)).toBe(30000);
    expect(estimateFareVnd(pricing, 1801)).toBe(31000);
    expect(estimateFareVnd(pricing, 1860)).toBe(31000);
    expect(estimateFareVnd(pricing, 1861)).toBe(32000);
    expect(estimateFareVnd({}, 600)).toBeNull();
    expect(estimateFareVnd(pricing, -5)).toBeNull();
    expect(estimateFareVnd(pricing, undefined)).toBeNull();
  });

  it('derives a display range of ~0.68 km per battery percent', () => {
    expect(estimateRangeKm(86)).toBe(58);
    expect(estimateRangeKm(100)).toBe(68);
    expect(estimateRangeKm(0)).toBe(0);
    expect(estimateRangeKm(-1)).toBeNull();
    expect(estimateRangeKm(101)).toBeNull();
    expect(estimateRangeKm(undefined)).toBeNull();
  });
});

describe('messageForRentalError', () => {
  it('maps every booking conflict code to its exact message and follow-up href', () => {
    expect(messageForRentalError({ code: 'VEHICLE_UNAVAILABLE' })).toEqual({ message: 'Xe vừa được người khác giữ. Chọn xe khác.', href: '/app/map' });
    expect(messageForRentalError({ code: 'ACTIVE_RENTAL_EXISTS' })).toEqual({ message: 'Bạn đang có chuyến chưa giải quyết.', href: null });
    expect(messageForRentalError({ code: 'VERIFIED_CCCD_REQUIRED' })).toEqual({ message: 'Cần giấy tờ đã xác minh để thuê xe.', href: '/app/profile' });
    expect(messageForRentalError({ code: 'INSUFFICIENT_BALANCE' })).toEqual({ message: 'Số dư ví không đủ để giữ xe.', href: '/app/wallet' });
    expect(messageForRentalError({ code: 'WALLET_UNAVAILABLE' })).toEqual({ message: 'Ví của bạn không khả dụng.', href: '/app/wallet' });
    expect(messageForRentalError({ code: 'STATION_UNAVAILABLE' })).toEqual({ message: 'Trạm nhận xe hiện không hoạt động.', href: '/app/map' });
    expect(messageForRentalError({ code: 'STATION_FULL' })).toEqual({ message: 'Trạm nhận xe đã đầy.', href: '/app/map' });
    expect(Object.keys(RENTAL_CONFLICT_MESSAGES).sort()).toEqual([
      'ACTIVE_RENTAL_EXISTS', 'INSUFFICIENT_BALANCE', 'STATION_FULL', 'STATION_UNAVAILABLE',
      'VEHICLE_UNAVAILABLE', 'VERIFIED_CCCD_REQUIRED', 'WALLET_UNAVAILABLE',
    ]);
  });

  it('prefers the conflict message over field errors and keeps null-link codes linkless', () => {
    const result = messageForRentalError({ code: 'ACTIVE_RENTAL_EXISTS', fieldErrors: { x: 'Trường lỗi.' }, message: 'Lỗi khác.' });
    expect(result).toEqual({ message: 'Bạn đang có chuyến chưa giải quyết.', href: null });
  });

  it('falls back to joined field errors, then the error message, then the default', () => {
    expect(messageForRentalError({ code: 'UNKNOWN', fieldErrors: { a: 'Lỗi A.', b: 'Lỗi B.' }, message: 'Tin chung.' }))
      .toEqual({ message: 'Lỗi A. Lỗi B.', href: null });
    expect(messageForRentalError({ code: 'UNKNOWN', message: 'Tin chung.' }))
      .toEqual({ message: 'Tin chung.', href: null });
    expect(messageForRentalError({ code: 'UNKNOWN' })).toEqual({ message: 'Không giữ được xe.', href: null });
    expect(messageForRentalError({})).toEqual({ message: 'Không giữ được xe.', href: null });
    expect(messageForRentalError(null)).toEqual({ message: 'Không giữ được xe.', href: null });
    expect(messageForRentalError(undefined)).toEqual({ message: 'Không giữ được xe.', href: null });
  });
});

describe('buildQuoteBreakdown', () => {
  it('returns the seven line items in render order with raw amounts', () => {
    const quote = {
      rental_fee: 50000,
      discount_amount: 5000,
      deposit_held: 200000,
      deposit_applied: 0,
      additional_payment: 45000,
      deposit_refund: 200000,
      total_amount: 45000,
      elapsed_seconds: 3661,
      quote_expires_at: '2026-12-10T10:05:00.000Z',
    };
    expect(buildQuoteBreakdown(quote)).toEqual([
      { key: 'rental_fee', label: 'Phí thuê', amount: 50000, kind: 'charge' },
      { key: 'discount_amount', label: 'Giảm giá', amount: 5000, kind: 'discount' },
      { key: 'deposit_held', label: 'Tiền cọc đã giữ', amount: 200000, kind: 'deposit' },
      { key: 'deposit_applied', label: 'Cọc cấn trừ', amount: 0, kind: 'deposit' },
      { key: 'additional_payment', label: 'Tiền thu thêm', amount: 45000, kind: 'payment' },
      { key: 'deposit_refund', label: 'Hoàn cọc', amount: 200000, kind: 'refund' },
      { key: 'total_amount', label: 'Tổng cần thanh toán', amount: 45000, kind: 'total' },
    ]);
  });

  it('keeps all seven items when fields are missing, and returns [] without a quote', () => {
    const items = buildQuoteBreakdown({ total_amount: 1 });
    expect(items).toHaveLength(7);
    expect(items[0].amount).toBeUndefined();
    expect(buildQuoteBreakdown(null)).toEqual([]);
    expect(buildQuoteBreakdown(undefined)).toEqual([]);
  });
});
