import React, { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useSubmit } from '../../lib/useSubmit.js';
import {
  useInvoice,
  useRentalDetail,
  useRentalSummary,
  useRentals,
  useReview,
} from '../../lib/customerResources.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { Overlay } from '../../lib/overlay.jsx';
import { EmptyState, ErrorState } from '../../lib/primitives.jsx';
import { stationNameMap } from '../catalog/stationCatalog.js';
import { useAllStations, useVehicleNameMap } from '../catalog/useCatalog.js';
import { HISTORY_RENTALS_PAGE_SIZE, BreakdownList, InvoiceSummary, KpiRow, ModalHead, PageHead, StatusBadge, invoiceStatusLabel, paginationFor, stationLabel, vehicleLabel } from './shared.jsx';
import { buildMonthOptions, csvCell, currentMonthValue, formatDuration, formatKm, isInMonth, monthRange, tripDistanceKm } from './historyLib.js';
import { ListShell } from './listShell.jsx';
import { buildInvoiceBreakdown } from '../../lib/billing.js';
import { resolveStatus } from '../../lib/statusVocabulary.js';

const STATUS_TABS = [
  { value: '', label: 'Tất cả' },
  { value: 'COMPLETED', label: resolveStatus('rental', 'COMPLETED').label },
  { value: 'CANCELLED', label: resolveStatus('rental', 'CANCELLED').label },
];

function ReviewBlock({ rentalId }) {
  // A failed load falls back to the review form, same as having no review yet.
  const reviewQuery = useReview(rentalId);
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
        // No invalidateReview here: a missing review is a 404 and errors are
        // not cached, so the next mount refetches; submittedReview covers
        // this mount (invalidating would flash the loading text over it).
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
  const rentalQuery = useRentalDetail(rentalId);
  // Invoice is a supplementary panel: its absence (incl. load failure) just hides it.
  const invoiceQuery = useInvoice(rentalId);
  const rental = rentalQuery.data;
  const invoice = invoiceQuery.data;
  const error = rentalQuery.error;

  return (
    <Overlay open onClose={onClose} label="Chi tiết chuyến đi">
      <div className="hist-detail">
        <ModalHead title={`Chuyến ${rentalId}`} onClose={onClose} closeLabel="Đóng chi tiết" iconSize={20} />
        {error && <ErrorState error={error} />}
        {rental && (
          <>
            <p><StatusBadge status={rental.status} /></p>
            <dl>
              <div><dt>Xe</dt><dd>{vehicleLabel(rental, vehicleNames)}</dd></div>
              <div><dt>Trạm nhận</dt><dd>{stationLabel(rental.pickup_station_id, stationNames)}</dd></div>
              {rental.actual_return_station_id && (
                <div><dt>Trạm trả</dt><dd>{stationLabel(rental.actual_return_station_id, stationNames)}</dd></div>
              )}
              <div><dt>Bắt đầu</dt><dd>{formatDateTime(rental.actual_start_time)}</dd></div>
              <div><dt>Kết thúc</dt><dd>{formatDateTime(rental.actual_end_time)}</dd></div>
              <div><dt>Thời gian thuê</dt><dd>{formatDuration(rental.elapsed_seconds) || '—'}</dd></div>
              <div><dt>Cọc đã giữ</dt><dd>{formatMoney(rental.deposit_held)}</dd></div>
              <div><dt>Tổng cước</dt><dd>{formatMoney(rental.total_price)}</dd></div>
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
  // Same rentalDetail/invoice entries as RentalDetail: opening one dialog
  // after the other serves the cache instead of refetching both reads.
  const rentalQuery = useRentalDetail(rentalId);
  const invoiceQuery = useInvoice(rentalId);
  const rental = rentalQuery.data;
  const invoice = invoiceQuery.data;
  const loading = rentalQuery.loading && !rental;
  const error = rentalQuery.error;
  const breakdown = buildInvoiceBreakdown(rental);
  const distanceKm = tripDistanceKm(rental, stationsById);
  const duration = formatDuration(rental?.elapsed_seconds);

  return (
    <Overlay open onClose={onClose} label="Hóa đơn điện tử" className="hist-invoice-panel">
      <div className="hist-invoice">
        <ModalHead
          title="Hóa đơn điện tử"
          sub={<p className="wal-hint">Mã chuyến {rentalId}{invoice ? ` · Mã hóa đơn ${invoice.id}` : ''}</p>}
          onClose={onClose}
          closeLabel="Đóng hóa đơn"
          iconSize={20}
          closeClassName="btn btn-icon btn-ghost hist-invoice-close"
        />
        {loading && <div role="status" aria-label="Đang tải hóa đơn"><span className="skeleton-line" /><span className="skeleton-line short" /></div>}
        {error && <ErrorState error={error} onRetry={() => { rentalQuery.reload(); invoiceQuery.reload(); }} />}
        {rental && (
          <>
            <dl className="hist-invoice-summary">
              <div><dt>Xe</dt><dd>{vehicleLabel(rental, vehicleNames)}</dd></div>
              <div><dt>Hành trình</dt><dd>{stationLabel(rental.pickup_station_id, stationNames)} → {stationLabel(rental.actual_return_station_id, stationNames)}</dd></div>
              <div><dt>Thời gian thuê</dt><dd>{formatDateTime(rental.actual_start_time)} — {formatDateTime(rental.actual_end_time)}{duration ? ` (${duration})` : ''}</dd></div>
              <div><dt>Quãng đường ước tính</dt><dd>{formatKm(distanceKm)}</dd></div>
            </dl>
            <BreakdownList
              className="hist-invoice-lines"
              items={[
                { key: 'base', label: 'Cước cơ bản (30 phút đầu)', amount: breakdown?.baseFare },
                {
                  key: 'extra',
                  label: 'Phí phát sinh theo thời gian',
                  amount: breakdown?.extraFee,
                  extraMinutes: breakdown?.extraMinutes,
                  perMinute: rental.extra_minute_price_snapshot,
                },
                {
                  key: 'discount',
                  label: 'Giảm giá (voucher)',
                  amountText: breakdown?.discount ? `−${formatMoney(breakdown.discount)}` : formatMoney(breakdown?.discount),
                },
                { key: 'total', label: 'Tổng thanh toán', amount: invoice?.total_amount ?? rental.total_price },
                {
                  key: 'method',
                  label: 'Phương thức thanh toán',
                  amountText: `Ví EVRide${invoice ? ` · ${invoiceStatusLabel(invoice.status)}` : ''}`,
                },
              ]}
              formatAmount={(item) => (item.key === 'extra' && item.extraMinutes != null
                ? `${formatMoney(item.amount)} (${item.extraMinutes} phút phát sinh × ${formatMoney(item.perMinute)}/phút)`
                : formatMoney(item.amount))}
            />
            <p className="wal-hint">Quãng đường ước tính theo tọa độ trạm nhận/trả; cước được tính theo thời gian thuê như máy chủ đã áp dụng.</p>
          </>
        )}
        <div className="wal-modal-actions hist-invoice-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Đóng</button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!rental}
            onClick={() => {
              const cleanup = () => {
                document.body.classList.remove('printing-invoice');
                window.removeEventListener('afterprint', cleanup);
              };
              document.body.classList.add('printing-invoice');
              window.addEventListener('afterprint', cleanup);
              window.print();
            }}
          >
            <Icon name="download" size={16} /> In / Lưu PDF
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

  const stationsQuery = useAllStations();
  const vehicleNamesQuery = useVehicleNameMap();
  const stations = useMemo(() => stationsQuery.data ?? [], [stationsQuery.data]);
  const stationNames = useMemo(() => stationNameMap(stations), [stations]);
  const stationsById = useMemo(
    () => Object.fromEntries(stations.map((station) => [String(station.id), station])),
    [stations],
  );
  const vehicleNames = useMemo(() => vehicleNamesQuery.data ?? {}, [vehicleNamesQuery.data]);

  const range = monthRange(month);
  const rentalsQuery = useRentals({ status: status || undefined, ...range, page, page_size: HISTORY_RENTALS_PAGE_SIZE });
  const summaryQuery = useRentalSummary(range);
  const rentalSummary = summaryQuery.data;
  const items = useMemo(() => rentalsQuery.data ?? [], [rentalsQuery.data]);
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

  // CSV source only: first 100 rentals (API page cap). Aggregates over a
  // capped page would silently lie for heavier users, so KPIs below use
  // server totals (meta) or an honest '—' instead. Export enables only
  // when this capped set is provably the complete history.
  const exportQuery = useRentals({ page: 1, page_size: 100 });
  const allTrips = exportQuery.data ?? [];
  const canExportComplete = exportQuery.data != null
    && Number(exportQuery.meta?.total ?? allTrips.length) <= allTrips.length;

  const matchesSearch = useCallback((item, needle) => {
    if (!needle) return true;
    return [
      String(item.id ?? ''),
      vehicleLabel(item, vehicleNames),
      stationLabel(item.pickup_station_id, stationNames),
      stationLabel(item.actual_return_station_id, stationNames),
      resolveStatus('rental', item.status).label,
    ].join(' ').toLowerCase().includes(needle);
  }, [stationNames, vehicleNames]);

  // Search runs over the loaded page, same as the Wallet history table.
  const needle = search.trim().toLowerCase();
  const visibleItems = useMemo(
    () => items.filter((item) => matchesSearch(item, needle)),
    [items, matchesSearch, needle],
  );

  const close = useCallback(() => setOpenId(null), []);
  const total = Number(meta.total ?? 0);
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
        vehicleLabel(item, vehicleNames),
        stationLabel(item.pickup_station_id, stationNames),
        stationLabel(item.actual_return_station_id, stationNames),
        formatDateTime(item.actual_start_time || item.created_at),
        tripDistanceKm(item, stationsById)?.toFixed(1).replace('.', ',') ?? '',
        item.total_price ?? '',
        resolveStatus('rental', item.status).label,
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

  return (
    <div className="customer-page wal-grid hist-page ev-stagger">
      <PageHead
        className="customer-page-head dash-head"
        title="Lịch sử & hóa đơn"
        sub="Theo dõi toàn bộ chuyến đi đã thực hiện, chi tiết quãng đường và tải hóa đơn điện tử"
        actions={(
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={!canExportComplete || !allTrips.length}
            onClick={exportCsv}
            title={canExportComplete ? undefined : 'Sao kê đầy đủ chỉ khả dụng khi toàn bộ lịch sử nằm trong 100 chuyến gần nhất'}
          >
            <Icon name="download" size={16} /> Xuất sao kê (CSV)
          </button>
        )}
      />

      <KpiRow
        ariaLabel="Tổng quan lịch sử chuyến đi"
        items={[
          {
            label: 'Tổng chuyến đi',
            value: allCountQuery.meta?.total ?? '—',
            detail: month === 'all' ? 'Tất cả thời gian' : `Kỳ ${month}`,
            spotlight: true,
          },
          {
            label: 'Tổng quãng đường',
            value: rentalSummary ? formatKm(rentalSummary.total_distance_km) : '—',
            detail: 'Ước tính theo trạm nhận/trả',
            spotlight: true,
          },
          {
            label: 'Tổng chi tiêu',
            value: rentalSummary ? formatMoney(rentalSummary.total_spent) : '—',
            detail: rentalSummary ? `${rentalSummary.completed_count} chuyến hoàn tất` : 'Trong kỳ đã chọn',
            modifier: 'balance',
            spotlight: true,
          },
          {
            label: 'Hóa đơn điện tử',
            value: completedCountQuery.meta?.total ?? '—',
            detail: 'Sẵn sàng tải PDF',
            spotlight: true,
          },
        ]}
      />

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
              placeholder="Tìm trong trang này: mã chuyến, trạm…"
              aria-label="Tìm mã chuyến hoặc trạm trong trang hiện tại"
              onChange={(event) => { setSearch(event.target.value); setPage(1); }}
            />
          </div>
        </div>

        <ListShell
          loading={loading}
          error={error}
          hasData={hasData}
          isEmpty={visibleItems.length === 0}
          onRetry={() => rentalsQuery.reload()}
          skeletonVariant="bare"
          skeletonLabel="Đang tải lịch sử"
          empty={hasActiveFilter ? (
            <div className="state-block">
              <span className="state-icon"><Icon name="search" size={22} /></span>
              <p className="state-title">Không tìm thấy chuyến đi phù hợp</p>
              <p className="state-text">Thử thay đổi từ khóa, trạng thái hoặc kỳ sao kê để xem các chuyến khác.</p>
              <button type="button" className="btn btn-outline btn-sm" onClick={resetFilters}>Đặt lại bộ lọc</button>
            </div>
          ) : (
            <EmptyState title="Chưa có chuyến nào" text="Các chuyến thuê của bạn sẽ xuất hiện tại đây." />
          )}
          pagination={total > HISTORY_RENTALS_PAGE_SIZE
            ? paginationFor(meta, HISTORY_RENTALS_PAGE_SIZE, page, setPage, 'chuyến')
            : null}
        >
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
                            <strong>{stationLabel(item.pickup_station_id, stationNames)}{item.actual_return_station_id ? ` → ${stationLabel(item.actual_return_station_id, stationNames)}` : ''}</strong>
                            <small>{vehicleLabel(item, vehicleNames)}</small>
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
                          <StatusBadge status={item.status} />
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
        </ListShell>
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
