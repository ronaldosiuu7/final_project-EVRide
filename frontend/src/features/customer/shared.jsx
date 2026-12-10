import React, { useEffect, useRef, useState } from 'react';

// Statuses that block creating a new rental (see docs/api-contract.md § unique active rental).
export const ACTIVE_RENTAL_STATUSES = ['RESERVED', 'IN_RENT', 'RETURN_PENDING', 'STOLEN', 'INCIDENT_PENDING'];

// Canonical rental status wording — one source for Overview/Rentals/History.
export const RENTAL_STATUS_LABELS = {
  RESERVED: 'Đang giữ xe',
  IN_RENT: 'Đang thuê',
  RETURN_PENDING: 'Chờ trả xe',
  COMPLETED: 'Hoàn tất',
  CANCELLED: 'Đã hủy',
  EXPIRED: 'Hết hạn giữ',
  STOLEN: 'Xe bị mất',
  INCIDENT_PENDING: 'Sự cố chờ xử lý',
  CLOSED_INCIDENT: 'Sự cố đã đóng',
};

export const RENTAL_STATUS_TONE = {
  RESERVED: 'warning',
  IN_RENT: 'info',
  RETURN_PENDING: 'warning',
  COMPLETED: 'success',
  CANCELLED: 'neutral',
  EXPIRED: 'neutral',
  STOLEN: 'danger',
  INCIDENT_PENDING: 'danger',
  CLOSED_INCIDENT: 'neutral',
};

export function StatusBadge({ status }) {
  return (
    <span className={`customer-status-badge tone-${RENTAL_STATUS_TONE[status] || 'neutral'}`}>
      {RENTAL_STATUS_LABELS[status] || status}
    </span>
  );
}

// Shared prev/next pagination (Wallet / History / Support tickets).
export function Pagination({ page, totalPages, total, label, onPrev, onNext }) {
  return (
    <div className="wal-pagination">
      <span>Trang {page} / {totalPages} · {total ?? 0} {label}</span>
      <span>
        <button type="button" disabled={page <= 1} onClick={onPrev}>Trước</button>
        {' '}
        <button type="button" disabled={page >= totalPages} onClick={onNext}>Sau</button>
      </span>
    </div>
  );
}

export function formatHoldCountdown(expiresAt, nowMs = Date.now()) {
  const ms = Date.parse(expiresAt || '');
  if (!Number.isFinite(ms)) return null;
  const s = Math.floor(Math.max(0, ms - nowMs) / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// Overview countdown card; refires onExpired once when the hold lapses.
export function HoldCountdown({ expiresAt, rentalId, onExpired }) {
  const [now, setNow] = useState(Date.now());
  const expiredRef = useRef(false);
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;

  useEffect(() => {
    expiredRef.current = false;
    const tick = () => {
      const nowMs = Date.now();
      setNow(nowMs);
      const exp = Date.parse(expiresAt || '');
      if (Number.isFinite(exp) && nowMs >= exp && !expiredRef.current) {
        expiredRef.current = true;
        onExpiredRef.current?.();
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [rentalId, expiresAt]);

  const text = formatHoldCountdown(expiresAt, now);
  if (!text) return null;
  const left = Date.parse(expiresAt || '') - now;
  return (
    <div className={`dash-countdown ${left < 300000 ? 'is-urgent' : ''}`}>
      <span>Thời gian giữ xe còn lại</span>
      <strong role="timer" aria-live="polite">{text}</strong>
    </div>
  );
}
