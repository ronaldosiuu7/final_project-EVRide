import React from 'react';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { labelForRentalStatus, toneForRentalStatus, useHoldCountdown } from './rentalLifecycle.js';

export function StatusBadge({ status }) {
  return (
    <span className={`customer-status-badge tone-${toneForRentalStatus(status)}`}>
      {labelForRentalStatus(status)}
    </span>
  );
}

// Per-list page sizes (all 10 today, kept per list so one list can change
// without touching the others). Each page must use its constant for BOTH the
// page_size query and its totalPages computation — never a second literal.
export const WALLET_TRANSACTIONS_PAGE_SIZE = 10;
export const HISTORY_RENTALS_PAGE_SIZE = 10;
export const SUPPORT_TICKETS_PAGE_SIZE = 10;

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

// Hold countdown in its three surface shapes: the overview card (default),
// the rentals-page timer (always rendered, '—' without a valid hold), and the
// bare topbar chip timer. All tick from the shared hold clock in rentalLifecycle.
// onExpired re-syncs real status from the server, never guesses.
export function HoldCountdown({ expiresAt, onExpired, variant = 'card' }) {
  const { label, isUrgent } = useHoldCountdown(expiresAt, { onExpired });

  if (variant === 'chip') {
    if (!label) return null;
    return <strong role="timer">{label}</strong>;
  }
  if (variant === 'timer') {
    return (
      <div className={`rent-hold-timer ${isUrgent ? 'is-urgent' : ''}`}>
        <span>Thời gian giữ xe còn lại</span>
        <strong role="timer" aria-live="polite">{label ?? '—'}</strong>
      </div>
    );
  }
  if (!label) return null;
  return (
    <div className={`dash-countdown ${isUrgent ? 'is-urgent' : ''}`}>
      <span>Thời gian giữ xe còn lại</span>
      <strong role="timer" aria-live="polite">{label}</strong>
    </div>
  );
}

// Completed-rental invoice panel. The rentals surface shows line-by-line
// detail plus a not-issued fallback; the history surface is a compact card
// that hides entirely without an invoice. Page-owned actions go in children.
export function InvoiceSummary({ invoice, variant = 'rentals', children }) {
  if (variant === 'history') {
    if (!invoice) return null;
    return (
      <div className="hist-card">
        <h3>Hóa đơn</h3>
        <p>Mã: <strong>{invoice.id}</strong> · {invoice.status}</p>
        <p>Tổng thanh toán: <strong>{formatMoney(invoice.total_amount)}</strong></p>
        <p className="wal-hint">Lập lúc {formatDateTime(invoice.created_at)}</p>
        {children}
      </div>
    );
  }
  return (
    <div className="rent-invoice">
      <h3>Hóa đơn hoàn tất</h3>
      {invoice ? (
        <>
          <p>Mã hóa đơn: <strong>{invoice.id}</strong></p>
          <p>Tổng thanh toán: <strong>{formatMoney(invoice.total_amount)}</strong></p>
          <p>Trạng thái: {invoice.status}</p>
          <p className="rent-muted">Ngày lập: {formatDateTime(invoice.created_at)}</p>
        </>
      ) : <p className="rent-muted">Hóa đơn chưa được phát hành. Vui lòng thử lại sau khi nhân viên quyết toán.</p>}
      {children}
    </div>
  );
}
