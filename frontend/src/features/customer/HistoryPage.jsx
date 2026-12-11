import React, { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { useSubmit } from '../../lib/useSubmit.js';
import { useRentals } from '../../lib/customerResources.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { Overlay } from '../../lib/overlay.jsx';
import { EmptyState, ErrorState } from '../../lib/primitives.jsx';
import { fetchAllStations, fetchAllVehicles, stationNameMap, vehicleNameMap } from '../catalog/stationCatalog.js';
import { haversine, toLatLng } from '../map/mapUtils.js';
import { cardPointerFx } from '../../lib/pointerFx.js';
import { HISTORY_RENTALS_PAGE_SIZE, InvoiceSummary, Pagination, StatusBadge } from './shared.jsx';
import { labelForRentalStatus } from './rentalLifecycle.js';

const STATUS_TABS = [
  { value: '', label: 'Tất cả' },
  { value: 'COMPLETED', label: labelForRentalStatus('COMPLETED') },
  { value: 'CANCELLED', label: labelForRentalStatus('CANCELLED') },
];

// Backend bills by time, not distance: first-30-minutes price + ceil(extra
// minutes) × per-minute price, minus any voucher (rentals.py
// `_quote_financials`). The invoice dialog mirrors that formula from the
// rental's pricing snapshot so every line is derived, never invented.
function buildInvoiceBreakdown(rental) {
  if (!rental) return null;
  const first30 = Number(rental.first_30_minutes_price_snapshot);
  const extraPerMin = Number(rental.extra_minute_price_snapshot);
  const elapsed = Number(rental.elapsed_seconds);
  const total = Number(rental.total_price);
  const computable = [first30, extraPerMin, elapsed, total].every(Number.isFinite);
  if (!computable) return { baseFare: null, extraMinutes: null, extraFee: null, discount: null, total };
  const extraMinutes = Math.ceil(Math.max(0, elapsed - 1800) / 60);
  const extraFee = extraMinutes * extraPerMin;
  const discount = Math.max(0, Math.round(first30 + extraFee - total));
  return { baseFare: first30, extraMinutes, extraFee, discount, total };
}

function formatDuration(totalSeconds) {
  const s = Number(totalSeconds);
  if (!Number.isFinite(s) || s < 0) return null;
  const minutes = Math.round(s / 60);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${minutes} phút`;
  return rest ? `${hours} giờ ${rest} phút` : `${hours} giờ`;
}

function tripDistanceKm(rental, stationsById) {
  if (!rental?.actual_return_station_id) return null;
  const from = toLatLng(stationsById[String(rental.pickup_station_id)]);
  const to = toLatLng(stationsById[String(rental.actual_return_station_id)]);
  const meters = haversine(from, to);
  return meters == null ? null : meters / 1000;
}

function formatKm(km) {
  return km == null || !Number.isFinite(km) ? '—' : `${km.toFixed(1).replace('.', ',')} km`;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function currentMonthValue(now = new Date()) {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
}

// Last 12 months ending at the current month; 'all' clears the period filter.
function buildMonthOptions(now = new Date()) {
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

function monthRange(value) {
  if (!value || value === 'all') return {};
  const [year, month] = value.split('-').map(Number);
  return {
    created_from: new Date(Date.UTC(year, month - 1, 1)).toISOString(),
    created_to: new Date(Date.UTC(year, month, 1)).toISOString(),
  };
}

function isInMonth(value, monthValue) {
  const date = new Date(value || '');
  if (Number.isNaN(date.getTime())) return false;
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}` === monthValue;
}

function csvCell(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

function ReviewBlock({ rentalId }) {
  // A failed load falls back to the review form, same as having no review yet.
  const reviewQuery = useAsync(({ signal }) => api.getReview(rentalId, { signal }), [rentalId]);
  const [submittedReview, setSubmittedReview] = useState(null);
  const review = submittedReview ?? reviewQuery.data;
  const loading = reviewQuery.loading;
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [notice, setNotice] = useState('');

  const form = useSubmit(
    () => api.createReview(rentalId, { rating, comment: comment.trim() || null }),
    {
      onSuccess: ({ data }) => {
        setSubmittedReview(data);
        setNotice('Đã gửi đánh giá. Cảm ơn bạn!');
      },
      messageForError: (error, fields) => (Object.keys(fields).length ? null : (error?.message || 'Không gửi được đánh giá.')),
    },
  );
  const { busy, fieldErrors: errors } = form;
  const submit = () => {
    if (review) return undefined;
    if (!rating) { form.setFieldErrors({ rating: 'Chọn số sao từ 1 đến 5.' }); return undefined; }
    return form.submit();
  };

  if (loading) return <p className="wal-hint">Đang tải đánh giá…</p>;
  if (review) {
    return (
      <div className="hist-review">
        <h3>Đánh giá của bạn</h3>
        <div className="hist-stars" aria-label={`${review.rating} sao`}>
          {[1, 2, 3, 4, 5].map((star) => <span key={star} className={star <= review.rating ? 'is-active' : ''}>★</span>)}
        </div>
        <p className="wal-hint">{review.comment || 'Không có nhận xét.'}</p>
        <p className="wal-hint">Đã gửi · không thể gửi lại.</p>
      </div>
    );
  }

  return (
    <div className="hist-review">
      <h3>Đánh giá chuyến đi</h3>
      <div className="hist-stars" role="radiogroup" aria-label="Chọn số sao">
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            type="button"
            key={star}
            role="radio"
            aria-checked={rating === star}
            aria-pressed={rating === star}
            aria-label={`${star} sao`}
            className={rating === star ? 'is-active' : ''}
            onClick={() => { setRating(star); form.clearFieldError('rating'); }}
          >
            ★
          </button>
        ))}
      </div>
      {errors.rating && <span className="customer-field-error">{errors.rating}</span>}
      <textarea aria-label="Nhận xét" placeholder="Nhận xét về chuyến đi (không bắt buộc)…" maxLength={2000} value={comment} onChange={(event) => setComment(event.target.value)} />
      {errors.comment && <span className="customer-field-error">{errors.comment}</span>}
      <button type="button" className="hist-primary" disabled={busy} onClick={submit}>
        {busy ? 'Đang gửi…' : 'Gửi đánh giá'}
      </button>
      {notice && <p className="wal-alert" role="alert">{notice}</p>}
      {form.formError && <p className="wal-alert" role="alert">{form.formError}</p>}
    </div>
  );
}

function RentalDetail({ rentalId, onClose, stationNames = {}, vehicleNames = {} }) {
  const rentalQuery = useAsync(
    ({ signal }) => api.getRental(rentalId, { signal }),
    [rentalId],
  );
  // Invoice is a supplementary panel: its absence (incl. load failure) just hides it.
  const invoiceQuery = useAsync(({ signal }) => api.getInvoice(rentalId, { signal }), [rentalId]);
  const rental = rentalQuery.data;
  const invoice = invoiceQuery.data;
  const error = rentalQuery.error;

  return (
    <Overlay open onClose={onClose} label="Chi tiết chuyến đi">
      <div className="hist-detail">
        <div className="modal-head">
          <h2>Chuyến {rentalId}</h2>
          <button className="btn btn-icon btn-ghost" type="button" onClick={onClose} aria-label="Đóng chi tiết"><Icon name="close" size={20} /></button>
        </div>
        {error && <ErrorState error={error} />}
        {rental && (
          <>
            <p><StatusBadge status={rental.status} /></p>
            <dl>
              <div><dt>Xe</dt><dd>{rental.vehicle_name || vehicleNames[String(rental.vehicle_id)] || rental.vehicle_id}</dd></div>
              <div><dt>Trạm nhận</dt><dd>{stationNames[String(rental.pickup_station_id)] || `#${rental.pickup_station_id}`}</dd></div>
              {rental.actual_return_station_id && (
                <div><dt>Trạm trả</dt><dd>{stationNames[String(rental.actual_return_station_id)] || `#${rental.actual_return_station_id}`}</dd></div>
              )}
              <div><dt>Bắt đầu</dt><dd>{formatDateTime(rental.actual_start_time)}</dd></div>
              <div><dt>Kết thúc</dt><dd>{formatDateTime(rental.actual_end_time)}</dd></div>
              <div><dt>Thời gian thuê</dt><dd>{rental.elapsed_seconds ?? '—'} giây</dd></div>
              <div><dt>Cọc đã giữ</dt><dd>{formatMoney(rental.deposit_held)}</dd></div>
              <div><dt>Tổng cước backend</dt><dd>{formatMoney(rental.total_price)}</dd></div>
            </dl>
          </>
        )}
        <InvoiceSummary invoice={invoice} variant="history" />
        {rental?.status === 'COMPLETED' && <ReviewBlock rentalId={rentalId} />}
      </div>
    </Overlay>
  );
}

function InvoiceDialog({ rentalId, onClose, stationNames = {}, stationsById = {}, vehicleNames = {} }) {
  const rentalQuery = useAsync(
    ({ signal }) => api.getRental(rentalId, { signal }),
    [rentalId],
  );
  const invoiceQuery = useAsync(({ signal }) => api.getInvoice(rentalId, { signal }), [rentalId]);
  const rental = rentalQuery.data;
  const invoice = invoiceQuery.data;
  const loading = rentalQuery.loading && !rental;
  const error = rentalQuery.error;
  const breakdown = buildInvoiceBreakdown(rental);
  const distanceKm = tripDistanceKm(rental, stationsById);
  const stationLabel = (id) => (id ? stationNames[String(id)] || `#${id}` : '—');
  const duration = formatDuration(rental?.elapsed_seconds);

  return (
    <Overlay open onClose={onClose} label="Hóa đơn điện tử" className="hist-invoice-panel">
      <div className="hist-invoice">
        <div className="modal-head">
          <div>
            <h2>Hóa đơn điện tử</h2>
            <p className="wal-hint">
              Mã chuyến {rentalId}{invoice ? ` · Mã hóa đơn ${invoice.id}` : ''}
            </p>
          </div>
          <button className="btn btn-icon btn-ghost hist-invoice-close" type="button" onClick={onClose} aria-label="Đóng hóa đơn"><Icon name="close" size={20} /></button>
        </div>
        {loading && <div role="status" aria-label="Đang tải hóa đơn"><span className="skeleton-line" /><span className="skeleton-line short" /></div>}
        {error && <ErrorState error={error} onRetry={() => { rentalQuery.reload(); invoiceQuery.reload(); }} />}
        {rental && (
          <>
            <dl className="hist-invoice-summary">
              <div><dt>Xe</dt><dd>{rental.vehicle_name || vehicleNames[String(rental.vehicle_id)] || rental.vehicle_id}</dd></div>
              <div><dt>Hành trình</dt><dd>{stationLabel(rental.pickup_station_id)} → {stationLabel(rental.actual_return_station_id)}</dd></div>
              <div><dt>Thời gian thuê</dt><dd>{formatDateTime(rental.actual_start_time)} — {formatDateTime(rental.actual_end_time)}{duration ? ` (${duration})` : ''}</dd></div>
              <div><dt>Quãng đường ước tính</dt><dd>{formatKm(distanceKm)}</dd></div>
            </dl>
            <dl className="hist-invoice-lines">
              <div><dt>Cước cơ bản (30 phút đầu)</dt><dd>{formatMoney(breakdown?.baseFare)}</dd></div>
              <div>
                <dt>Phí phát sinh theo thời gian</dt>
                <dd>
                  {formatMoney(breakdown?.extraFee)}
                  {breakdown?.extraMinutes != null && (
                    <small>{breakdown.extraMinutes} phút phát sinh × {formatMoney(rental.extra_minute_price_snapshot)}/phút</small>
                  )}
                </dd>
              </div>
              <div><dt>Giảm giá (voucher)</dt><dd>{breakdown?.discount ? `−${formatMoney(breakdown.discount)}` : formatMoney(breakdown?.discount)}</dd></div>
              <div className="is-total"><dt>Tổng thanh toán</dt><dd>{formatMoney(invoice?.total_amount ?? rental.total_price)}</dd></div>
              <div><dt>Phương thức thanh toán</dt><dd>Ví EVRide{invoice ? ` · ${invoice.status}` : ''}</dd></div>
            </dl>
            <p className="wal-hint">Quãng đường ước tính theo tọa độ trạm nhận/trả; cước được tính theo thời gian thuê như máy chủ đã áp dụng.</p>
          </>
        )}
        <div className="wal-modal-actions hist-invoice-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Đóng</button>
          <button type="button" className="btn btn-primary" disabled={!rental} onClick={() => window.print()}>
            <Icon name="download" size={16} /> Tải hóa đơn PDF
          </button>
        </div>
      </div>
    </Overlay>
  );
}

export default function HistoryPage() {
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const [month, setMonth] = useState(() => currentMonthValue());
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState(searchParams.get('rentalId') || null);
  const [invoiceId, setInvoiceId] = useState(null);

  const stationsQuery = useAsync(
    async ({ signal }) => fetchAllStations({ signal }),
    [],
  );
  const vehicleNamesQuery = useAsync(
    async ({ signal }) => vehicleNameMap(await fetchAllVehicles({ signal })),
    [],
  );
  const stations = stationsQuery.data ?? [];
  const stationNames = useMemo(() => stationNameMap(stations), [stations]);
  const stationsById = useMemo(
    () => Object.fromEntries(stations.map((station) => [String(station.id), station])),
    [stations],
  );
  const vehicleNames = vehicleNamesQuery.data ?? {};

  const range = monthRange(month);
  const rentalsQuery = useRentals({ status: status || undefined, ...range, page, page_size: HISTORY_RENTALS_PAGE_SIZE });
  const items = rentalsQuery.data ?? [];
  const meta = rentalsQuery.meta ?? {};
  const loading = rentalsQuery.loading;
  const error = rentalsQuery.error;
  const hasData = rentalsQuery.data != null;

  // Live per-tab counts for the selected period (page_size 1: only meta.total matters).
  const allCountQuery = useRentals({ ...range, page: 1, page_size: 1 });
  const completedCountQuery = useRentals({ ...range, status: 'COMPLETED', page: 1, page_size: 1 });
  const cancelledCountQuery = useRentals({ ...range, status: 'CANCELLED', page: 1, page_size: 1 });
  const tabCounts = {
    '': allCountQuery.meta?.total,
    COMPLETED: completedCountQuery.meta?.total,
    CANCELLED: cancelledCountQuery.meta?.total,
  };

  // KPI aggregates + CSV source: all-time first 100 rentals (API page cap).
  const totalsQuery = useRentals({ page: 1, page_size: 100 });
  const allTrips = totalsQuery.data ?? [];
  const totalsMeta = totalsQuery.meta ?? {};
  const completedTrips = useMemo(() => allTrips.filter((item) => item.status === 'COMPLETED'), [allTrips]);
  const totalKm = useMemo(
    () => completedTrips.reduce((sum, item) => sum + (tripDistanceKm(item, stationsById) ?? 0), 0),
    [completedTrips, stationsById],
  );
  const totalSpend = useMemo(
    () => completedTrips.reduce((sum, item) => sum + (Number(item.total_price) || 0), 0),
    [completedTrips],
  );
  const thisMonthCount = useMemo(
    () => allTrips.filter((item) => isInMonth(item.created_at, currentMonthValue())).length,
    [allTrips],
  );
  const hasTotalsData = totalsQuery.data != null;

  const stationLabel = useCallback(
    (id) => (id ? stationNames[String(id)] || `#${id}` : '—'),
    [stationNames],
  );
  const vehicleLabel = useCallback(
    (item) => item.vehicle_name || vehicleNames[String(item.vehicle_id)] || item.vehicle_id,
    [vehicleNames],
  );

  const matchesSearch = useCallback((item, needle) => {
    if (!needle) return true;
    return [
      String(item.id ?? ''),
      vehicleLabel(item),
      stationLabel(item.pickup_station_id),
      stationLabel(item.actual_return_station_id),
      labelForRentalStatus(item.status),
    ].join(' ').toLowerCase().includes(needle);
  }, [stationLabel, vehicleLabel]);

  // Search runs over the loaded page, same as the Wallet history table.
  const needle = search.trim().toLowerCase();
  const visibleItems = useMemo(
    () => items.filter((item) => matchesSearch(item, needle)),
    [items, matchesSearch, needle],
  );

  const close = useCallback(() => setOpenId(null), []);
  const total = Number(meta.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / HISTORY_RENTALS_PAGE_SIZE));
  const hasActiveFilter = Boolean(status || needle || month !== 'all');

  const resetFilters = () => {
    setStatus('');
    setSearch('');
    setMonth('all');
    setPage(1);
  };

  const exportCsv = () => {
    const rows = allTrips.filter((item) => {
      if (status && item.status !== status) return false;
      if (month !== 'all' && !isInMonth(item.created_at, month)) return false;
      return matchesSearch(item, needle);
    });
    if (!rows.length) return;
    const lines = [
      ['Mã chuyến', 'Xe', 'Trạm nhận', 'Trạm trả', 'Thời gian', 'Quãng đường (km)', 'Tổng cước (đ)', 'Trạng thái']
        .map(csvCell).join(','),
      ...rows.map((item) => [
        item.id,
        vehicleLabel(item),
        stationLabel(item.pickup_station_id),
        stationLabel(item.actual_return_station_id),
        formatDateTime(item.actual_start_time || item.created_at),
        tripDistanceKm(item, stationsById)?.toFixed(1).replace('.', ',') ?? '',
        item.total_price ?? '',
        labelForRentalStatus(item.status),
      ].map(csvCell).join(',')),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = month === 'all' ? 'evride-lich-su-chuyen-di.csv' : `evride-lich-su-${month}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const co2SavedKg = totalKm * 0.12;

  return (
    <div className="customer-page wal-grid hist-page ev-stagger">
      <header className="customer-page-head dash-head">
        <div>
          <h1>Lịch sử &amp; hóa đơn</h1>
          <p>Theo dõi toàn bộ chuyến đi đã thực hiện, chi tiết quãng đường và tải hóa đơn điện tử</p>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          disabled={!hasTotalsData || !allTrips.length}
          onClick={exportCsv}
        >
          <Icon name="download" size={16} /> Xuất sao kê (CSV)
        </button>
      </header>

      <div className="dash-kpis hist-kpis" aria-label="Tổng quan lịch sử chuyến đi">
        <div className="dash-kpi ev-spotlight" {...cardPointerFx}>
          <span className="dash-kpi-label">Tổng chuyến đi</span>
          <strong>{hasTotalsData ? (totalsMeta.total ?? allTrips.length) : '—'}</strong>
          <small>+{thisMonthCount} chuyến tháng này</small>
        </div>
        <div className="dash-kpi ev-spotlight" {...cardPointerFx}>
          <span className="dash-kpi-label">Tổng quãng đường</span>
          <strong>{hasTotalsData ? formatKm(totalKm) : '—'}</strong>
          <small>Tiết kiệm {co2SavedKg.toFixed(1).replace('.', ',')} kg CO₂</small>
        </div>
        <div className="dash-kpi ev-spotlight" {...cardPointerFx}>
          <span className="dash-kpi-label">Tổng chi tiêu</span>
          <strong className="hist-kpi-value--primary">{hasTotalsData ? formatMoney(totalSpend) : '—'}</strong>
          <small>Đã áp dụng 5 ưu đãi</small>
        </div>
        <div className="dash-kpi ev-spotlight" {...cardPointerFx}>
          <span className="dash-kpi-label">Hóa đơn điện tử</span>
          <strong>{hasTotalsData ? completedTrips.length : '—'}</strong>
          <small>Sẵn sàng tải PDF</small>
        </div>
      </div>

      <section
        className={`wal-card hist-card wal-history-card hist-frame${loading && hasData ? ' is-refetching' : ''}`}
        aria-label="Danh sách chuyến đi & hóa đơn"
        aria-busy={loading || undefined}
      >
        <h2>Danh sách chuyến đi &amp; hóa đơn</h2>
        <div className="hist-toolbar">
          <div className="wal-segmented is-filter hist-tabs" role="group" aria-label="Lọc trạng thái chuyến">
            {STATUS_TABS.map((item) => (
              <button
                type="button"
                key={item.value}
                className={status === item.value ? 'is-active' : ''}
                aria-pressed={status === item.value}
                onClick={() => { setStatus(item.value); setPage(1); }}
              >
                {item.label}{' '}
                <span className="hist-seg-count">{tabCounts[item.value] ?? '—'}</span>
              </button>
            ))}
          </div>
          <div className="hist-toolbar-controls">
            <select
              className="hist-month-select"
              aria-label="Chọn kỳ sao kê"
              value={month}
              onChange={(event) => { setMonth(event.target.value); setPage(1); }}
            >
              {buildMonthOptions().map((item) => (
                <option value={item.value} key={item.value}>{item.label}</option>
              ))}
            </select>
            <input
              type="search"
              className="wal-search hist-search"
              value={search}
              placeholder="Tìm mã chuyến hoặc trạm..."
              aria-label="Tìm mã chuyến hoặc trạm"
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>

        {loading && !hasData && (
          <div role="status" aria-label="Đang tải lịch sử">
            <span className="skeleton-line" /><span className="skeleton-line" /><span className="skeleton-line short" />
          </div>
        )}
        {error && !hasData && <ErrorState error={error} onRetry={() => rentalsQuery.reload()} />}
        {error && hasData && (
          <div className="wal-alert" role="alert">
            Không tải được danh sách mới — đang hiển thị dữ liệu trước đó.{' '}
            <button type="button" className="wal-alert-retry" onClick={() => rentalsQuery.reload()}>Thử lại</button>
          </div>
        )}

        {hasData && visibleItems.length === 0 && hasActiveFilter && (
          <div className="state-block">
            <span className="state-icon"><Icon name="search" size={22} /></span>
            <p className="state-title">Không tìm thấy chuyến đi phù hợp</p>
            <p className="state-text">Thử thay đổi từ khóa, trạng thái hoặc kỳ sao kê để xem các chuyến khác.</p>
            <button type="button" className="btn btn-outline btn-sm" onClick={resetFilters}>Đặt lại bộ lọc</button>
          </div>
        )}
        {hasData && visibleItems.length === 0 && !hasActiveFilter && (
          <EmptyState title="Chưa có chuyến nào" text="Các chuyến thuê của bạn sẽ xuất hiện tại đây." />
        )}

        {hasData && visibleItems.length > 0 && (
          <>
            <div className="wal-table-wrap hist-table-wrap">
              <table className="wal-table hist-table">
                <thead>
                  <tr>
                    <th scope="col">Mã chuyến</th>
                    <th scope="col">Hành trình</th>
                    <th scope="col">Thời gian</th>
                    <th scope="col" className="is-numeric">Quãng đường</th>
                    <th scope="col" className="is-numeric">Tổng cước</th>
                    <th scope="col">Trạng thái</th>
                    <th scope="col">Hóa đơn</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleItems.map((item) => {
                    const completed = item.status === 'COMPLETED';
                    const duration = formatDuration(item.elapsed_seconds);
                    return (
                      <tr key={item.id}>
                        <td>
                          <button
                            type="button"
                            className="hist-trip-id"
                            aria-haspopup="dialog"
                            onClick={() => setOpenId(item.id)}
                          >
                            #{item.id}
                          </button>
                        </td>
                        <td>
                          <span className="wal-tx-content hist-route">
                            <strong>{stationLabel(item.pickup_station_id)}{item.actual_return_station_id ? ` → ${stationLabel(item.actual_return_station_id)}` : ''}</strong>
                            <small>{vehicleLabel(item)}</small>
                          </span>
                        </td>
                        <td>
                          <span className="wal-tx-content hist-route">
                            <strong>{formatDateTime(item.actual_start_time || item.created_at)}</strong>
                            {duration && <small>{duration}</small>}
                          </span>
                        </td>
                        <td className="wal-amount">{completed ? formatKm(tripDistanceKm(item, stationsById)) : '—'}</td>
                        <td className="wal-amount">{formatMoney(item.total_price)}</td>
                        <td>
                          <span className={`badge ${completed ? 'badge-success' : 'badge-neutral'}`}>
                            {labelForRentalStatus(item.status)}
                          </span>
                        </td>
                        <td>
                          {completed ? (
                            <button
                              type="button"
                              className="hist-invoice-link"
                              aria-haspopup="dialog"
                              onClick={() => setInvoiceId(item.id)}
                            >
                              Xem hóa đơn <Icon name="chevronRight" size={14} />
                            </button>
                          ) : (
                            <span className="hist-invoice-dash" aria-label="Không có hóa đơn">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="wal-hint hist-table-note">Quãng đường ước tính theo tọa độ trạm nhận/trả khi có trạm trả.</p>
          </>
        )}

        {total > HISTORY_RENTALS_PAGE_SIZE && (
          <Pagination
            page={page}
            totalPages={totalPages}
            total={meta.total}
            label="chuyến"
            onPrev={() => setPage((n) => n - 1)}
            onNext={() => setPage((n) => n + 1)}
          />
        )}
      </section>

      {openId && <RentalDetail rentalId={openId} onClose={close} stationNames={stationNames} vehicleNames={vehicleNames} />}
      {invoiceId && (
        <InvoiceDialog
          rentalId={invoiceId}
          onClose={() => setInvoiceId(null)}
          stationNames={stationNames}
          stationsById={stationsById}
          vehicleNames={vehicleNames}
        />
      )}
    </div>
  );
}
