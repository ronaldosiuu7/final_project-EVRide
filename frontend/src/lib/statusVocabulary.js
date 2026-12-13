// Canonical status vocabulary: one home for the label + tone of every
// badge-rendered status. Pages must not redefine per-page status maps;
// they import a helper (or StatusBadge in shared.jsx, which delegates to
// resolveStatus here).
//
// Domains and statuses below are characterisation-pinned: every entry was
// verified against the backend CHECK constraints (backend/app/models.py)
// and the strings/tones previously hard-coded on the pages. Do not invent
// statuses or wording here without a matching backend/frontend usage.
// Vehicle carries a tone like every other domain: the admin surface
// badges vehicle status, and resolveStatus is the one door for it.

// Rental (backend RentalStatus; previously owned by rentalLifecycle.js).
const RENTAL_STATUSES = {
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
const WALLET_TRANSACTION_STATUSES = {
  PENDING: { label: 'Đang xử lý', tone: 'warning' },
  SUCCESS: { label: 'Thành công', tone: 'success' },
  FAILED: { label: 'Thất bại', tone: 'danger' },
};

// Wallet transaction type (backend ck_wallet_transactions_type; no tone —
// types render as content text, not badges). Credit types display with a
// leading '+', the rest with '−' on WalletPage.
const WALLET_TRANSACTION_TYPE_LABELS = {
  TOPUP: 'Nạp tiền',
  WITHDRAW: 'Rút tiền',
  RENTAL_PAYMENT: 'Thanh toán thuê',
  RENTAL_DEPOSIT: 'Cọc giữ xe',
  RENTAL_REFUND: 'Hoàn cọc',
  COMPENSATION_PAYMENT: 'Bồi thường',
  COMPENSATION_REFUND: 'Hoàn bồi thường',
};

const WALLET_CREDIT_TYPES = new Set(['TOPUP', 'RENTAL_REFUND', 'COMPENSATION_REFUND']);

// Support ticket (backend ck_support_tickets_status).
const TICKET_STATUSES = {
  OPEN: { label: 'Mở', tone: 'warning' },
  IN_PROGRESS: { label: 'Đang xử lý', tone: 'info' },
  RESOLVED: { label: 'Đã giải quyết', tone: 'success' },
  CLOSED: { label: 'Đã đóng', tone: 'neutral' },
};

// User document (backend verified_status + document_type constraints).
const DOCUMENT_STATUSES = {
  PENDING: { label: 'Chờ duyệt', tone: 'warning' },
  VERIFIED: { label: 'Đã xác minh', tone: 'success' },
  REJECTED: { label: 'Bị từ chối', tone: 'danger' },
};

export const DOCUMENT_TYPES = [
  { value: 'CCCD', label: 'CCCD' },
  { value: 'PASSPORT', label: 'Hộ chiếu' },
  { value: 'DRIVER_LICENSE', label: 'Bằng lái' },
];

// Vehicle (frontend catalog vocabulary).
const VEHICLE_STATUSES = {
  AVAILABLE: { label: 'Sẵn sàng', tone: 'success' },
  RESERVED: { label: 'Đã giữ xe', tone: 'warning' },
  IN_RENT: { label: 'Đang thuê', tone: 'info' },
  RETURN_PENDING: { label: 'Chờ trả xe', tone: 'warning' },
  MAINTENANCE: { label: 'Đang bảo trì', tone: 'warning' },
  INCIDENT_PENDING: { label: 'Sự cố chờ xử lý', tone: 'danger' },
};

const DOCUMENT_TYPE_LABELS = Object.fromEntries(DOCUMENT_TYPES.map((type) => [type.value, type.label]));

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

export function labelForWalletTransactionStatus(status) {
  return WALLET_TRANSACTION_STATUSES[status]?.label ?? status;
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

export function labelForDocumentStatus(status) {
  return DOCUMENT_STATUSES[status]?.label ?? status;
}

export function labelForDocumentType(type) {
  return DOCUMENT_TYPE_LABELS[type] ?? type;
}

// Preserves stationCatalog's original fallback chain exactly.
export function labelForVehicleStatus(status) {
  return VEHICLE_STATUSES[status]?.label || status || '';
}
