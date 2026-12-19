import { haversine, toLatLng } from '../map/mapUtils.js';

// Pure history derivations extracted from HistoryPage so they are unit
// testable without mounting the page (month math, duration/distance
// formatting, CSV cell escaping).

export function formatDuration(totalSeconds) {
  const s = Number(totalSeconds);
  if (!Number.isFinite(s) || s < 0) return null;
  const minutes = Math.round(s / 60);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${minutes} phút`;
  return rest ? `${hours} giờ ${rest} phút` : `${hours} giờ`;
}

export function tripDistanceKm(rental, stationsById) {
  if (!rental?.actual_return_station_id) return null;
  const from = toLatLng(stationsById[String(rental.pickup_station_id)]);
  const to = toLatLng(stationsById[String(rental.actual_return_station_id)]);
  const meters = haversine(from, to);
  return meters == null ? null : meters / 1000;
}

export function formatKm(km) {
  return km == null || !Number.isFinite(km) ? '—' : `${km.toFixed(1).replace('.', ',')} km`;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

export function currentMonthValue(now = new Date()) {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
}

// Last 12 months ending at the current month; 'all' clears the period filter.
export function buildMonthOptions(now = new Date()) {
  const options = [{ value: 'all', label: 'Tất cả thời gian' }];
  for (let i = 0; i < 12; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    options.push({
      value: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`,
      label: `Tháng ${d.getMonth() + 1}/${d.getFullYear()}`,
    });
  }
  return options;
}

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

export function monthRange(value) {
  if (!value || value === 'all') return {};
  const [year, month] = value.split('-').map(Number);
  return {
    created_from: new Date(Date.UTC(year, month - 1, 1) - VN_OFFSET_MS).toISOString(),
    created_to: new Date(Date.UTC(year, month, 1) - VN_OFFSET_MS).toISOString(),
  };
}

export function isInMonth(value, monthValue) {
  const date = new Date(value || '');
  if (Number.isNaN(date.getTime())) return false;
  const vnDate = new Date(date.getTime() + VN_OFFSET_MS);
  return `${vnDate.getUTCFullYear()}-${pad2(vnDate.getUTCMonth() + 1)}` === monthValue;
}

export function csvCell(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}
