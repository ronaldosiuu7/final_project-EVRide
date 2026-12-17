import React from 'react';
import { Link } from 'react-router-dom';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { cardPointerFx } from '../../lib/pointerFx.js';
import { Icon } from '../../lib/icons.jsx';
import { Overlay } from '../../lib/overlay.jsx';
import { useHoldCountdown } from './rentalLifecycle.js';
import { resolveStatus } from '../../lib/statusVocabulary.js';

// Badge seam: label+tone come from statusVocabulary per domain
// ('rental' | 'walletTransaction' | 'ticket' | 'document' | 'vehicle').
// Defaulting to 'rental' keeps every pre-existing caller unchanged.
export function StatusBadge({ status, domain = 'rental' }) {
  const { label, tone } = resolveStatus(domain, status);
  return (
    <span className={`customer-status-badge tone-${tone}`}>
      {label}
    </span>
  );
}

// KYC stage derived from the documents list — the one VERIFIED/PENDING
// derivation every surface switches on (layout nav, map gate, overview
// hero/KPI). `documents == null` means not loaded yet.
export function kycStage(documents) {
  if (documents == null) return { state: 'loading', verified: false, pending: false };
  const verified = documents.some((doc) => doc?.verified_status === 'VERIFIED');
  const pending = !verified && documents.some((doc) => doc?.verified_status === 'PENDING');
  return { state: verified ? 'verified' : pending ? 'pending' : 'none', verified, pending };
}

// Display-name fallbacks shared by the history/overview surfaces: snapshot
// name first, then the catalog name map, then the raw id (station form keeps
// the `#id` / dash conventions those pages already rendered).
export function vehicleLabel(item, vehicleNames) {
  return item?.vehicle_name || vehicleNames?.[String(item?.vehicle_id)] || item?.vehicle_id;
}

export function stationLabel(id, stationNames) {
  return id ? stationNames?.[String(id)] || `#${id}` : '—';
}

export function clampedBatteryPercent(value) {
  if (value == null) return null;
  const pct = Number(value);
  return Number.isFinite(pct) ? Math.min(100, Math.max(0, Math.round(pct))) : null;
}

// Per-list page sizes (all 10 today, kept per list so one list can change
// without touching the others). Each page must use its constant for BOTH the
// page_size query and its totalPages computation — never a second literal.
export const WALLET_TRANSACTIONS_PAGE_SIZE = 10;
export const HISTORY_RENTALS_PAGE_SIZE = 10;
export const SUPPORT_TICKETS_PAGE_SIZE = 10;

// KPI row shared by Overview / Wallet / History. Pages pass plain data
// (label/value/detail, optional href for a Link card, a semantic modifier
// token, verified state, spotlight fx); this module owns the dash-kpi
// markup, the Link-vs-div choice and cardPointerFx. Skeleton variant
// renders `count` placeholder cards, aria-hidden like the old hand-rolled
// loading blocks.
const KPI_MODIFIER_CLASSES = {
  balance: 'dash-kpi--balance',
  kyc: 'dash-kpi--kyc',
};

export function KpiRow({ items = [], ariaLabel, className = '', skeleton = false, count = 4 }) {
  const rowClass = `dash-kpis${className ? ` ${className}` : ''}`;

  if (skeleton) {
    return (
      <div className={rowClass} aria-hidden="true">
        {Array.from({ length: count }, (_, i) => (
          <div className="dash-kpi" key={i}><span className="skeleton-line short" /></div>
        ))}
      </div>
    );
  }

  return (
    <div className={rowClass} aria-label={ariaLabel}>
      {items.map((item, index) => {
        const classes = [
          'dash-kpi',
          item.modifier ? (KPI_MODIFIER_CLASSES[item.modifier] ?? `dash-kpi--${item.modifier}`) : '',
          item.spotlight ? 'ev-spotlight' : '',
          item.verified ? 'is-verified' : '',
        ].filter(Boolean).join(' ');
        const fx = item.spotlight ? cardPointerFx : undefined;
        const content = (
          <>
            <span className="dash-kpi-label">{item.label}</span>
            <strong>{item.value}</strong>
            {item.detail != null && <small>{item.detail}</small>}
          </>
        );
        return item.href ? (
          <Link key={index} className={classes} to={item.href} {...fx}>{content}</Link>
        ) : (
          <div key={index} className={classes} {...fx}>{content}</div>
        );
      })}
    </div>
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

// Generic money breakdown list: billing builders already return ordered
// {key,label,amount} items (buildQuoteBreakdown) or fields that map onto
// them 1:1 (buildInvoiceBreakdown) — surfaces render through this instead
// of hand-mapping the same dl rows per page. `formatAmount` lets a caller
// suffix a line (e.g. elapsed minutes on the rental fee).
export function BreakdownList({ items, className = 'cust-dl', formatAmount = formatMoney }) {
  if (!items?.length) return null;
  return (
    <dl className={className}>
      {items.map((item) => (
        <div key={item.key ?? item.label}>
          <dt>{item.label}</dt>
          <dd>{item.amountText != null ? item.amountText : formatAmount(item)}</dd>
        </div>
      ))}
    </dl>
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

// Frame-only shells (Wave 3): presentation wrappers shared by the customer
// pages. They own no state, no submit handler and no fetch — form values,
// busy/fieldErrors and every mutation stay in the page that calls them, and
// the rendered DOM/class output matches the hand-written markup they replace.
export function ModalHead({ title, sub = null, onClose, closeLabel = 'Đóng', iconSize = 19, className = 'modal-head', closeClassName = 'btn btn-icon btn-ghost' }) {
  const heading = (
    <>
      <h2>{title}</h2>
      {sub}
    </>
  );
  return (
    <div className={className}>
      {sub ? <div>{heading}</div> : heading}
      <button type="button" className={closeClassName} onClick={onClose} aria-label={closeLabel}>
        <Icon name="close" size={iconSize} />
      </button>
    </div>
  );
}

export function ConfirmShell({ open, onClose, label, title, className = '', children, actions }) {
  return (
    <Overlay open={open} onClose={onClose} label={label}>
      <div className={`rent-confirm${className ? ` ${className}` : ''}`}>
        <h2>{title}</h2>
        {children}
        <div className="rent-inline-actions">{actions}</div>
      </div>
    </Overlay>
  );
}

export function PageHead({ title, sub = null, className = 'customer-page-head', copyClassName = undefined, bare = false, actions = null }) {
  const heading = (
    <>
      <h1>{title}</h1>
      {sub && <p>{sub}</p>}
    </>
  );
  return (
    <header className={className}>
      {bare ? heading : <div className={copyClassName}>{heading}</div>}
      {actions}
    </header>
  );
}

export function paginationFor(meta, pageSize, page, setPage, label) {
  return {
    page,
    totalPages: Math.max(1, Math.ceil(Number(meta?.total || 0) / pageSize)),
    total: meta?.total,
    label,
    onPrev: () => setPage((n) => n - 1),
    onNext: () => setPage((n) => n + 1),
  };
}

const INVOICE_STATUS_LABELS = {
  PAID: 'Đã thanh toán',
  UNPAID: 'Chưa thanh toán',
  CANCELLED: 'Đã hủy',
};

export function invoiceStatusLabel(status) {
  return INVOICE_STATUS_LABELS[status] ?? status;
}

// Completed-rental invoice panel. The rentals surface shows line-by-line
// detail plus a not-issued fallback; the history surface is a compact card
// that hides entirely without an invoice. Page-owned actions go in children.
export function InvoiceSummary({ invoice, variant = 'rentals', loading = false, children }) {
  if (variant === 'history') {
    if (!invoice) return null;
    return (
      <div className="hist-card">
        <h3>Hóa đơn</h3>
        <p>Mã: <strong>{invoice.id}</strong> · {invoiceStatusLabel(invoice.status)}</p>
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
          <p>Trạng thái: {invoiceStatusLabel(invoice.status)}</p>
          <p className="rent-muted">Ngày lập: {formatDateTime(invoice.created_at)}</p>
        </>
      ) : loading ? <p className="rent-muted">Đang tải hóa đơn…</p>
        : <p className="rent-muted">Hóa đơn chưa được phát hành. Vui lòng thử lại sau khi nhân viên quyết toán.</p>}
      {children}
    </div>
  );
}
