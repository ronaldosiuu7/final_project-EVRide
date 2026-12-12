import { useCallback, useRef, useSyncExternalStore } from 'react';

// Billing derivations (quote breakdown, live fare estimate) live in billing.js;
// re-exported here so existing imports from this module keep working.
export { buildQuoteBreakdown, estimateFareVnd } from './billing.js';

// Rental lifecycle derivations: step/active selection and hold countdown
// (billing derivations re-exported above; status label/tone lives in
// statusVocabulary.js, re-exported below). Fetching stays with callers
// (useAsync + lib/api.js); this module only derives.

// Statuses that block creating a new rental (see docs/api-contract.md § unique active rental).
export const ACTIVE_RENTAL_STATUSES = ['RESERVED', 'IN_RENT', 'RETURN_PENDING', 'STOLEN', 'INCIDENT_PENDING'];

export const INCIDENT_RENTAL_STATUSES = ['STOLEN', 'INCIDENT_PENDING'];

// Canonical rental status wording now lives in statusVocabulary.js (the
// one vocabulary module); re-exported here so Overview/Rentals/Layout/
// History importers keep working unchanged.
export {
  RENTAL_STATUS_LABELS,
  RENTAL_STATUS_TONE,
  labelForRentalStatus,
  toneForRentalStatus,
} from './statusVocabulary.js';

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

// Single shared hold clock behind every countdown: one 1s interval exists only
// while a subscriber has a future expiresAt, expiry broadcasts once per
// expiresAt while subscribers for it remain, and each adapter derives its own
// values from the shared now. Evaluations run on subscribe/retarget, each tick,
// and when the tab becomes visible again; onExpired fires after commit only —
// never during render — and callers gate on RESERVED themselves.
let holdClockNowMs = Date.now();
const holdClockSubscribers = new Set();
const holdClockListeners = new Set();
const holdClockFiredTargets = new Set();
let holdClockTimer = null;

function getHoldClockSnapshot() {
  return holdClockNowMs;
}

function handleVisibilityChange() {
  if (!document.hidden) evaluateHoldClock();
}

function syncHoldClockInterval(nowMs) {
  const hasFuture = [...holdClockSubscribers].some(
    (subscriber) => subscriber.expiresAtMs !== null && subscriber.expiresAtMs > nowMs,
  );
  if (hasFuture && holdClockTimer === null) {
    holdClockTimer = setInterval(evaluateHoldClock, 1000);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
  } else if (!hasFuture && holdClockTimer !== null) {
    clearInterval(holdClockTimer);
    holdClockTimer = null;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  }
}

function evaluateHoldClock() {
  const nowMs = Date.now();
  holdClockNowMs = nowMs;
  const dueTargets = [...new Set(
    [...holdClockSubscribers]
      .map((subscriber) => subscriber.expiresAtMs)
      .filter((expiresAtMs) => expiresAtMs !== null && nowMs >= expiresAtMs),
  )];
  for (const expiresAtMs of dueTargets) {
    if (holdClockFiredTargets.has(expiresAtMs)) continue;
    holdClockFiredTargets.add(expiresAtMs);
    for (const subscriber of [...holdClockSubscribers]) {
      if (subscriber.expiresAtMs !== expiresAtMs) continue;
      try {
        subscriber.onExpired?.();
      } catch {
        // One surface's callback must not starve the remaining surfaces.
      }
    }
  }
  syncHoldClockInterval(nowMs);
  for (const listener of [...holdClockListeners]) listener();
}

export function useHoldCountdown(expiresAt, { onExpired } = {}) {
  const parsed = Date.parse(expiresAt || '');
  const expiresAtMs = Number.isFinite(parsed) ? parsed : null;
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;

  const subscribe = useCallback((onStoreChange) => {
    const record = { expiresAtMs, onExpired: () => onExpiredRef.current?.() };
    holdClockSubscribers.add(record);
    // A null target derives null forever, so it never needs tick notifications.
    if (expiresAtMs !== null) holdClockListeners.add(onStoreChange);
    evaluateHoldClock();
    return () => {
      holdClockSubscribers.delete(record);
      holdClockListeners.delete(onStoreChange);
      if (
        expiresAtMs !== null
        && ![...holdClockSubscribers].some((subscriber) => subscriber.expiresAtMs === expiresAtMs)
      ) {
        holdClockFiredTargets.delete(expiresAtMs);
      }
      syncHoldClockInterval(Date.now());
    };
  }, [expiresAtMs]);

  const nowMs = useSyncExternalStore(subscribe, getHoldClockSnapshot, getHoldClockSnapshot);
  const remainingMs = holdRemainingMs(expiresAt, nowMs);
  return {
    remainingMs,
    label: formatHoldCountdown(expiresAt, nowMs),
    isUrgent: remainingMs !== null && remainingMs < HOLD_URGENT_THRESHOLD_MS,
    isExpired: remainingMs !== null && remainingMs <= 0,
  };
}

// Live-trip telemetry derivations for the rentals page. The fare estimate
// behind estimateFareVnd (re-exported above) lives in billing.js.
export function formatElapsedClock(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return null;
  const s = Math.floor(totalSeconds);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

// Compact variant for the overview live pill: the leading hours field is
// omitted while under an hour (`24:18`, becoming `01:24:18` at one hour).
// Validation/flooring stay canonical via formatElapsedClock — invalid,
// negative, or non-number input is null, never a clamped `00:00`.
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
  'Gạt chân chống và khóa cổ xe qua app',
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
