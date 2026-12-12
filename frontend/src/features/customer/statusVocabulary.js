// Canonical status vocabulary: one home for the label + tone of every
// badge-rendered status in the customer portal. Pages must not redefine
// per-page status maps; they import a helper (or StatusBadge in shared.jsx,
// which delegates to resolveStatus here). Derived *_LABELS / *_TONE maps are
// exported only so pre-existing importers (rentalLifecycle, stationCatalog)
// keep working unchanged via re-export.
//
// Domains and statuses below are characterisation-pinned: every entry was
// verified against the backend CHECK constraints (backend/app/models.py)
// and the strings/tones previously hard-coded on the pages. Do not invent
// statuses or wording here without a matching backend/frontend usage.
// Vehicle is label-only: no owned surface badged a vehicle tone
// (landing/map show the label as text), so its entries carry no tone and
// resolveStatus falls back to 'neutral' if ever badged.

function labelsOf(table) {
  return Object.fromEntries(Object.entries(table).map(([status, entry]) => [status, entry.label]));
}

function tonesOf(table) {
  return Object.fromEntries(Object.entries(table).map(([status, entry]) => [status, entry.tone]));
}

// Rental (backend RentalStatus; previously owned by rentalLifecycle.js).
export const RENTAL_STATUSES = {
  RESERVED: { label: 'Đang giữ xe', tone: 'warning' },
  IN_RENT: { label: 'Đang thuê', tone: 'info' },
  RETURN_PENDING: { label: 'Chờ nhân viên tiếp nhận', tone: 'warning' },
  COMPLETED: { label: 'Hoàn tất', tone: 'success' },
  CANCELLED: { label: 'Đã hủy', tone: 'neutral' },
  EXPIRED: { label: 'Hết hạn giữ', tone: 'neutral' },
  STOLEN: { label: 'Xe bị mất', tone: 'danger' },
  INCIDENT_PENDING: { label: 'Sự cố chờ xử lý', tone: 'danger' },
  CLOSED_INCIDENT: { label: 'Sự cố đã đóng', tone: 'neutral' },
};

// Wallet transaction status (backend ck_wallet_transactions_status).
export const WALLET_TRANSACTION_STATUSES = {
  PENDING: { label: 'Đang xử lý', tone: 'warning' },
  SUCCESS: { label: 'Thành công', tone: 'success' },
  FAILED: { label: 'Thất bại', tone: 'danger' },
};

// Wallet transaction type (backend ck_wallet_transactions_type; no tone —
// types render as content text, not badges). Credit types display with a
// leading '+', the rest with '−' on WalletPage.
export const WALLET_TRANSACTION_TYPE_LABELS = {
  TOPUP: 'Nạp tiền',
  WITHDRAW: 'Rút tiền',
  RENTAL_PAYMENT: 'Thanh toán thuê',
  RENTAL_DEPOSIT: 'Cọc giữ xe',
  RENTAL_REFUND: 'Hoàn cọc',
  COMPENSATION_PAYMENT: 'Bồi thường',
  COMPENSATION_REFUND: 'Hoàn bồi thường',
};

export const WALLET_CREDIT_TYPES = new Set(['TOPUP', 'RENTAL_REFUND', 'COMPENSATION_REFUND']);

// Support ticket (backend ck_support_tickets_status).
export const TICKET_STATUSES = {
  OPEN: { label: 'Mở', tone: 'warning' },
  IN_PROGRESS: { label: 'Đang xử lý', tone: 'info' },
  RESOLVED: { label: 'Đã giải quyết', tone: 'success' },
  CLOSED: { label: 'Đã đóng', tone: 'neutral' },
};

// User document (backend verified_status + document_type constraints).
export const DOCUMENT_STATUSES = {
  PENDING: { label: 'Chờ duyệt', tone: 'warning' },
  VERIFIED: { label: 'Đã xác minh', tone: 'success' },
  REJECTED: { label: 'Bị từ chối', tone: 'danger' },
};

export const DOCUMENT_TYPES = [
  { value: 'CCCD', label: 'CCCD' },
  { value: 'PASSPORT', label: 'Hộ chiếu' },
  { value: 'DRIVER_LICENSE', label: 'Bằng lái' },
];

// Vehicle (frontend catalog vocabulary; RENTED arrives aliased as IN_RENT
// upstream in adminData, so this map intentionally keeps IN_RENT).
export const VEHICLE_STATUSES = {
  AVAILABLE: { label: 'Sẵn sàng' },
  RESERVED: { label: 'Đã giữ xe' },
  IN_RENT: { label: 'Đang thuê' },
  RETURN_PENDING: { label: 'Chờ trả xe' },
  MAINTENANCE: { label: 'Đang bảo trì' },
  INCIDENT_PENDING: { label: 'Sự cố chờ xử lý' },
};

export const RENTAL_STATUS_LABELS = labelsOf(RENTAL_STATUSES);
export const RENTAL_STATUS_TONE = tonesOf(RENTAL_STATUSES);
export const WALLET_TRANSACTION_STATUS_LABELS = labelsOf(WALLET_TRANSACTION_STATUSES);
export const WALLET_TRANSACTION_STATUS_TONE = tonesOf(WALLET_TRANSACTION_STATUSES);
export const TICKET_STATUS_LABELS = labelsOf(TICKET_STATUSES);
export const TICKET_STATUS_TONE = tonesOf(TICKET_STATUSES);
export const DOCUMENT_STATUS_LABELS = labelsOf(DOCUMENT_STATUSES);
export const DOCUMENT_STATUS_TONE = tonesOf(DOCUMENT_STATUSES);
export const DOCUMENT_TYPE_LABELS = Object.fromEntries(DOCUMENT_TYPES.map((type) => [type.value, type.label]));
export const VEHICLE_STATUS_LABELS = labelsOf(VEHICLE_STATUSES);

const STATUS_TABLES = {
  rental: RENTAL_STATUSES,
  walletTransaction: WALLET_TRANSACTION_STATUSES,
  ticket: TICKET_STATUSES,
  document: DOCUMENT_STATUSES,
  vehicle: VEHICLE_STATUSES,
};

// Generic seam behind StatusBadge: unknown domain/status keeps the raw
// status as its label and the neutral tone, matching every page's old
// inline fallback.
export function resolveStatus(domain, status) {
  const entry = STATUS_TABLES[domain]?.[status];
  return { label: entry?.label ?? status, tone: entry?.tone || 'neutral' };
}

export function labelForRentalStatus(status) {
  return RENTAL_STATUSES[status]?.label ?? status;
}

export function toneForRentalStatus(status) {
  return RENTAL_STATUSES[status]?.tone || 'neutral';
}

export function labelForWalletTransactionStatus(status) {
  return WALLET_TRANSACTION_STATUSES[status]?.label ?? status;
}

export function toneForWalletTransactionStatus(status) {
  return WALLET_TRANSACTION_STATUSES[status]?.tone || 'neutral';
}

export function labelForWalletTransactionType(type) {
  return WALLET_TRANSACTION_TYPE_LABELS[type] ?? type;
}

export function isCreditWalletTransactionType(type) {
  return WALLET_CREDIT_TYPES.has(type);
}

export function labelForTicketStatus(status) {
  return TICKET_STATUSES[status]?.label ?? status;
}

export function toneForTicketStatus(status) {
  return TICKET_STATUSES[status]?.tone || 'neutral';
}

export function labelForDocumentStatus(status) {
  return DOCUMENT_STATUSES[status]?.label ?? status;
}

export function toneForDocumentStatus(status) {
  return DOCUMENT_STATUSES[status]?.tone || 'neutral';
}

export function labelForDocumentType(type) {
  return DOCUMENT_TYPE_LABELS[type] ?? type;
}

// Preserves stationCatalog's original fallback chain exactly.
export function labelForVehicleStatus(status) {
  return VEHICLE_STATUS_LABELS[status] || status || '';
}
