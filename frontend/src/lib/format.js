const moneyFormatter = new Intl.NumberFormat('vi-VN', {
  style: 'currency',
  currency: 'VND',
  maximumFractionDigits: 0,
});

// null khác với "0.00": null = chưa xác định, "0.00" = xác nhận không phát sinh.
export function formatMoney(value) {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return moneyFormatter.format(num);
}

export function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh',
  }).format(date);
}

export function formatDuration(seconds) {
  if (seconds === null || seconds === undefined) return '—';
  const total = Math.max(0, Math.floor(Number(seconds)));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours > 0
    ? `${hours}g ${String(minutes).padStart(2, '0')}p ${String(secs).padStart(2, '0')}s`
    : `${minutes}p ${String(secs).padStart(2, '0')}s`;
}

export function isStale(recordedAt, thresholdSeconds = 60, serverTime) {
  if (!recordedAt) return true;
  const base = serverTime ? new Date(serverTime).getTime() : Date.now();
  return base - new Date(recordedAt).getTime() > thresholdSeconds * 1000;
}

export const STATUS_LABELS = {
  RESERVED: 'Đã giữ xe', IN_RENT: 'Đang thuê', RETURN_PENDING: 'Chờ trả xe',
  COMPLETED: 'Hoàn tất', CANCELLED: 'Đã hủy', EXPIRED: 'Hết hạn giữ',
  STOLEN: 'Mất/trộm', INCIDENT_PENDING: 'Sự cố chờ xử lý', CLOSED_INCIDENT: 'Đóng sự cố',
  OPEN: 'Mở', IN_PROGRESS: 'Đang xử lý', RESOLVED: 'Đã giải quyết', CLOSED: 'Đã đóng',
  PENDING: 'Chờ duyệt', VERIFIED: 'Đã xác minh', REJECTED: 'Từ chối',
  ACTIVE: 'Hoạt động', READY: 'Sẵn sàng',
};

export const STATUS_TONES = {
  RESERVED: 'info', IN_RENT: 'warning', RETURN_PENDING: 'info', COMPLETED: 'success',
  CANCELLED: 'default', EXPIRED: 'danger', STOLEN: 'danger', INCIDENT_PENDING: 'danger',
  CLOSED_INCIDENT: 'default', OPEN: 'warning', IN_PROGRESS: 'info', RESOLVED: 'success',
  CLOSED: 'default', PENDING: 'warning', VERIFIED: 'success', REJECTED: 'danger',
  ACTIVE: 'success', READY: 'success',
};

export function label(value) {
  return STATUS_LABELS[value] || value || '—';
}

export function tone(value) {
  return STATUS_TONES[value] || 'default';
}

export function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
