import React from 'react';
import { labelForRentalStatus, toneForRentalStatus, useHoldCountdown } from './rentalLifecycle.js';

export function StatusBadge({ status }) {
  return (
    <span className={`customer-status-badge tone-${toneForRentalStatus(status)}`}>
      {labelForRentalStatus(status)}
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

// Overview countdown card; refires onExpired once when the hold lapses.
export function HoldCountdown({ expiresAt, onExpired }) {
  const { label, isUrgent } = useHoldCountdown(expiresAt, { onExpired });
  if (!label) return null;
  return (
    <div className={`dash-countdown ${isUrgent ? 'is-urgent' : ''}`}>
      <span>Thời gian giữ xe còn lại</span>
      <strong role="timer" aria-live="polite">{label}</strong>
    </div>
  );
}
