import { useCallback, useRef, useSyncExternalStore } from 'react';

// Rental lifecycle derivations: step/active selection and hold countdown.
// Fetching stays with callers (useAsync + lib/api.js); this module only
// derives. Billing derivations live in lib/billing.js; status label/tone
// lives in lib/statusVocabulary.js — import those directly.

// Statuses that block creating a new rental (see docs/api-contract.md § unique active rental).
export const ACTIVE_RENTAL_STATUSES = ['RESERVED', 'IN_RENT', 'RETURN_PENDING', 'STOLEN', 'INCIDENT_PENDING'];

export const INCIDENT_RENTAL_STATUSES = ['STOLEN', 'INCIDENT_PENDING'];

export function isActiveRentalStatus(status) {
  return ACTIVE_RENTAL_STATUSES.includes(status);
}

export function isIncidentRentalStatus(status) {
  return INCIDENT_RENTAL_STATUSES.includes(status);
}

// First active rental in list order — the semantics every caller used inline.
export function selectActiveRental(rentals) {
  return (rentals ?? []).find((item) => isActiveRentalStatus(item?.status)) || null;
}

// Coarse phase every surface actually switches on. Pages branch on the
// phase once instead of re-spelling status literals (`IN_RENT ||
// RETURN_PENDING` was copied across Rentals/Overview/Layout). Fine-grained
// distinctions inside a phase (e.g. RETURN_PENDING checklist step) still
// read the raw status via stepIndexForStatus.
export function phaseForStatus(status) {
  if (!status) return 'idle';
  if (status === 'RESERVED') return 'hold';
  if (status === 'IN_RENT' || status === 'RETURN_PENDING') return 'rolling';
  if (isIncidentRentalStatus(status)) return 'incident';
  if (status === 'COMPLETED') return 'completed';
  if (status === 'CANCELLED' || status === 'EXPIRED' || status === 'CLOSED_INCIDENT') return 'closed';
  return 'idle';
}

// Progress step shown by the rentals page stepper; unknown/terminal states stay -1.
export function stepIndexForStatus(status) {
  switch (status) {
    case 'RESERVED': return 0;
    case 'IN_RENT':
    case 'STOLEN':
    case 'INCIDENT_PENDING': return 1;
    case 'RETURN_PENDING': return 2;
    case 'COMPLETED': return 3;
    default: return -1;
  }
}

// Below this remaining hold time the countdown is presented as urgent.
export const HOLD_URGENT_THRESHOLD_MS = 300000;

export function holdRemainingMs(expiresAt, nowMs = Date.now()) {
  const ms = Date.parse(expiresAt || '');
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, ms - nowMs);
}

export function formatHoldCountdown(expiresAt, nowMs = Date.now()) {
  const remaining = holdRemainingMs(expiresAt, nowMs);
  if (remaining === null) return null;
  const s = Math.floor(remaining / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// One shared-clock factory behind every ticker in this module: a single
// interval exists only while some subscriber's predicate holds, evaluations
// run on subscribe/retarget, each tick, and on tab visibility return, and
// each adapter derives its own values from the shared now via
// useSyncExternalStore. Subscribers that never need ticks (null target)
// derive a constant and are never notified. `onTick` runs before listeners
// are notified (the hold clock fires expiry callbacks there — after commit,
// never during render); `onUnsubscribe` lets an adapter clean up per-target
// bookkeeping once its last subscriber for that target leaves.
function createSharedNowClock({ shouldTick, onTick, onUnsubscribe } = {}) {
  let nowMs = Date.now();
  const subscribers = new Set();
  const listeners = new Set();
  let timer = null;

  function getSnapshot() {
    return nowMs;
  }

  function handleVisibilityChange() {
    if (!document.hidden) evaluate();
  }

  function syncInterval() {
    const checkedAt = Date.now();
    const active = [...subscribers].some(
      (subscriber) => (shouldTick ? shouldTick(subscriber, checkedAt) : subscriber.needsTick),
    );
    if (active && timer === null) {
      timer = setInterval(evaluate, 1000);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', handleVisibilityChange);
      }
    } else if (!active && timer !== null) {
      clearInterval(timer);
      timer = null;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    }
  }

  function evaluate() {
    nowMs = Date.now();
    onTick?.(nowMs, subscribers);
    syncInterval();
    for (const listener of [...listeners]) listener();
  }

  function subscribe(record, onStoreChange) {
    subscribers.add(record);
    if (record.needsTick) listeners.add(onStoreChange);
    evaluate();
    return () => {
      subscribers.delete(record);
      listeners.delete(onStoreChange);
      onUnsubscribe?.(record, subscribers);
      syncInterval();
    };
  }

  return { subscribe, getSnapshot };
}

// Single shared hold clock behind every countdown: one 1s interval exists only
// while a subscriber has a future expiresAt, expiry broadcasts once per
// expiresAt while subscribers for it remain, and each adapter derives its own
// values from the shared now. Callers gate on RESERVED themselves.
const holdClockFiredTargets = new Set();
const holdClock = createSharedNowClock({
  shouldTick: (subscriber, nowMs) => subscriber.expiresAtMs !== null && subscriber.expiresAtMs > nowMs,
  onTick: (nowMs, subscribers) => {
    const dueTargets = [...new Set(
      [...subscribers]
        .map((subscriber) => subscriber.expiresAtMs)
        .filter((expiresAtMs) => expiresAtMs !== null && nowMs >= expiresAtMs),
    )];
    for (const expiresAtMs of dueTargets) {
      if (holdClockFiredTargets.has(expiresAtMs)) continue;
      holdClockFiredTargets.add(expiresAtMs);
      for (const subscriber of [...subscribers]) {
        if (subscriber.expiresAtMs !== expiresAtMs) continue;
        try {
          subscriber.onExpired?.();
        } catch {
          // One surface's callback must not starve the remaining surfaces.
        }
      }
    }
  },
  onUnsubscribe: (record, subscribers) => {
    if (
      record.expiresAtMs !== null
      && ![...subscribers].some((subscriber) => subscriber.expiresAtMs === record.expiresAtMs)
    ) {
      holdClockFiredTargets.delete(record.expiresAtMs);
    }
  },
});

export function useHoldCountdown(expiresAt, { onExpired } = {}) {
  const parsed = Date.parse(expiresAt || '');
  const expiresAtMs = Number.isFinite(parsed) ? parsed : null;
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;

  const subscribe = useCallback(
    (onStoreChange) => holdClock.subscribe(
      {
        expiresAtMs,
        // A null target derives null forever, so it never needs tick notifications.
        needsTick: expiresAtMs !== null,
        onExpired: () => onExpiredRef.current?.(),
      },
      onStoreChange,
    ),
    [expiresAtMs],
  );

  const nowMs = useSyncExternalStore(subscribe, holdClock.getSnapshot, holdClock.getSnapshot);
  const remainingMs = holdRemainingMs(expiresAt, nowMs);
  return {
    remainingMs,
    label: formatHoldCountdown(expiresAt, nowMs),
    isUrgent: remainingMs !== null && remainingMs < HOLD_URGENT_THRESHOLD_MS,
    isExpired: remainingMs !== null && remainingMs <= 0,
  };
}

// Live elapsed seconds for a rolling trip. Pure core beside the shared
// ride clock below: a finite start derives from the given now, otherwise
// the server-stamped elapsed_seconds is the fallback. RETURN_PENDING is
// frozen at the server stop point (elapsed_seconds or return_initiated_at)
// and never ticks past it.
export function liveElapsedSeconds(rental, nowMs) {
  if (rental?.status === 'RETURN_PENDING') {
    if (rental.elapsed_seconds != null) return rental.elapsed_seconds;
    const startMs = rental.actual_start_time ? Date.parse(rental.actual_start_time) : NaN;
    const returnMs = rental.return_initiated_at ? Date.parse(rental.return_initiated_at) : NaN;
    if (Number.isFinite(startMs) && Number.isFinite(returnMs)) {
      return Math.max(0, Math.floor((returnMs - startMs) / 1000));
    }
    return null;
  }
  const startMs = rental?.actual_start_time ? Date.parse(rental.actual_start_time) : NaN;
  if (Number.isFinite(startMs)) {
    return Math.max(0, Math.floor((nowMs - startMs) / 1000));
  }
  return rental?.elapsed_seconds ?? null;
}

// Single shared ride clock: one 1s interval exists only while a subscriber
// has a finite ride start; each subscriber derives elapsed from the shared
// now. Subscribers without a finite start (including frozen RETURN_PENDING)
// derive the server fallback and never need tick notifications.
const rideClock = createSharedNowClock({
  shouldTick: (subscriber) => subscriber.startMs !== null,
});

export function useLiveRideClock(rental) {
  const frozen = rental?.status === 'RETURN_PENDING';
  const parsed = !frozen && rental?.actual_start_time ? Date.parse(rental.actual_start_time) : NaN;
  const startMs = Number.isFinite(parsed) ? parsed : null;

  const subscribe = useCallback(
    (onStoreChange) => rideClock.subscribe(
      {
        startMs,
        // No finite start derives the server fallback forever, so it never
        // needs tick notifications.
        needsTick: startMs !== null,
      },
      onStoreChange,
    ),
    [startMs],
  );

  const nowMs = useSyncExternalStore(subscribe, rideClock.getSnapshot, rideClock.getSnapshot);
  return liveElapsedSeconds(rental, nowMs);
}

// Live-trip telemetry derivations. The fare estimate itself
// (estimateFareVnd) lives in lib/billing.js; useLiveRideClock above owns
// the ticking, these helpers only format its elapsed value.
export function formatElapsedClock(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return null;
  const s = Math.floor(totalSeconds);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

// Same clock without the leading "00:" for the overview pill.
export function formatElapsedPillClock(totalSeconds) {
  const clock = formatElapsedClock(totalSeconds);
  if (clock === null) return null;
  return clock.startsWith('00:') ? clock.slice(3) : clock;
}

// Display-only range estimate: no range field exists on the vehicle contract,
// so this derives ~0.68 km per battery percent (86% ≈ 58 km, 100% ≈ 68 km).
export const RANGE_KM_PER_BATTERY_PERCENT = 0.68;

export function estimateRangeKm(batteryPercent) {
  const pct = Number(batteryPercent);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
  return Math.round(pct * RANGE_KM_PER_BATTERY_PERCENT);
}

export const RETURN_CHECKLIST_STEPS = [
  'Đưa xe vào vạch đỗ tại trạm EVRide hợp lệ',
  'Gạt chân chống và dựng xe vững tại vạch đỗ',
  'Chụp ảnh xe đỗ đúng nơi quy định',
];

// Booking-conflict vocabulary: error code -> message + follow-up destination.
// The rentals page owns display (alert + "Xử lý tại đây" link) and whether to
// append the separating space before that link.
export const RENTAL_CONFLICT_MESSAGES = {
  VEHICLE_UNAVAILABLE: { message: 'Xe vừa được người khác giữ. Chọn xe khác.', href: '/app/map' },
  ACTIVE_RENTAL_EXISTS: { message: 'Bạn đang có chuyến chưa giải quyết.', href: null },
  VERIFIED_CCCD_REQUIRED: { message: 'Cần giấy tờ đã xác minh để thuê xe.', href: '/app/profile' },
  INSUFFICIENT_BALANCE: { message: 'Số dư ví không đủ để giữ xe.', href: '/app/wallet' },
  WALLET_UNAVAILABLE: { message: 'Ví của bạn không khả dụng.', href: '/app/wallet' },
  STATION_UNAVAILABLE: { message: 'Trạm nhận xe hiện không hoạt động.', href: '/app/map' },
  STATION_FULL: { message: 'Trạm nhận xe đã đầy.', href: '/app/map' },
};

export function messageForRentalError(error) {
  const conflict = RENTAL_CONFLICT_MESSAGES[error?.code];
  if (conflict) return conflict;
  const fieldText = Object.values(error?.fieldErrors || {}).join(' ');
  return { message: fieldText || error?.message || 'Không giữ được xe.', href: null };
}
