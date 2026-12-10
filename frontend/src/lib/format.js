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

export function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
