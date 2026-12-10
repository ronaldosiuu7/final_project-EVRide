import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, extractFieldErrors } from '../../lib/api.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { Overlay } from '../../lib/overlay.jsx';
import { EmptyState, ErrorState } from '../landing/ui.jsx';
import { Pagination, StatusBadge } from './shared.jsx';

const FILTERS = [
  { value: '', label: 'Tất cả chuyến' },
  { value: 'COMPLETED', label: 'Hoàn tất' },
  { value: 'CANCELLED', label: 'Đã hủy' },
  { value: 'EXPIRED', label: 'Hết hạn' },
];

function ReviewBlock({ rentalId }) {
  const [review, setReview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    api.getReview(rentalId)
      .then(({ data }) => { if (active) { setReview(data); setLoading(false); } })
      .catch(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [rentalId]);

  const submit = async () => {
    if (busy || review) return;
    if (!rating) { setErrors({ rating: 'Chọn số sao từ 1 đến 5.' }); return; }
    setBusy(true);
    setErrors({});
    try {
      const { data } = await api.createReview(rentalId, { rating, comment: comment.trim() || null });
      setReview(data);
      setNotice('Đã gửi đánh giá. Cảm ơn bạn!');
    } catch (error) {
      const fields = extractFieldErrors(error);
      if (Object.keys(fields).length) setErrors(fields);
      else setNotice(error?.message || 'Không gửi được đánh giá.');
    } finally {
      setBusy(false);
    }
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
            onClick={() => { setRating(star); setErrors((current) => ({ ...current, rating: undefined })); }}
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
    </div>
  );
}

function RentalDetail({ rentalId, onClose, stationNames = {}, vehicleNames = {} }) {
  const [rental, setRental] = useState(null);
  const [invoice, setInvoice] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    api.getRental(rentalId)
      .then(({ data }) => { if (active) setRental(data); })
      .catch((err) => { if (active) setError(err); });
    api.getInvoice(rentalId)
      .then(({ data }) => { if (active) setInvoice(data); })
      .catch(() => { if (active) setInvoice(null); });
    return () => { active = false; };
  }, [rentalId]);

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
        {invoice && (
          <div className="hist-card">
            <h3>Hóa đơn</h3>
            <p>Mã: <strong>{invoice.id}</strong> · {invoice.status}</p>
            <p>Tổng thanh toán: <strong>{formatMoney(invoice.total_amount)}</strong></p>
            <p className="wal-hint">Lập lúc {formatDateTime(invoice.created_at)}</p>
          </div>
        )}
        {rental?.status === 'COMPLETED' && <ReviewBlock rentalId={rentalId} />}
      </div>
    </Overlay>
  );
}

export default function HistoryPage() {
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState([]);
  const [meta, setMeta] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [openId, setOpenId] = useState(searchParams.get('rentalId') || null);
  const [reloadKey, setReloadKey] = useState(0);
  const [stationNames, setStationNames] = useState({});
  const [vehicleNames, setVehicleNames] = useState({});

  // Names for display only; failures fall back to raw ids.
  useEffect(() => {
    let active = true;
    Promise.allSettled([
      api.stations({ page: 1, page_size: 100 }),
      api.vehicles({ page: 1, page_size: 100 }),
    ]).then(([stationsRes, vehiclesRes]) => {
      if (!active) return;
      if (stationsRes.status === 'fulfilled') {
        setStationNames(Object.fromEntries((stationsRes.value.data || []).map((s) => [String(s.id), s.name])));
      }
      if (vehiclesRes.status === 'fulfilled') {
        setVehicleNames(Object.fromEntries((vehiclesRes.value.data || []).map((v) => [String(v.id), v.name])));
      }
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api.getRentals({ status: status || undefined, page, page_size: 10 })
      .then(({ data, meta: responseMeta }) => {
        if (!active) return;
        setItems(data || []); setMeta(responseMeta || {}); setLoading(false); setError(null);
      })
      .catch((err) => { if (active) { setError(err); setLoading(false); } });
    return () => { active = false; };
  }, [status, page, reloadKey]);

  const close = useCallback(() => setOpenId(null), []);
  const totalPages = Math.max(1, Math.ceil(Number(meta.total || 0) / 10));

  return (
    <div className="customer-page wal-grid ev-stagger">
      <header className="customer-page-head">
        <h1>Lịch sử thuê & hóa đơn</h1>
        <p>Xem lại các chuyến đi, hóa đơn và gửi đánh giá cho chuyến đã hoàn tất</p>
      </header>
      <section className="hist-card">
        <div className="wal-filters cust-filterbar">
          <select aria-label="Lọc trạng thái chuyến" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
            {FILTERS.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}
          </select>
          <button type="button" className="hist-primary" onClick={() => setReloadKey((n) => n + 1)}>Tải lại</button>
        </div>
        {loading && <div role="status" aria-label="Đang tải lịch sử"><span className="skeleton-line" /><span className="skeleton-line" /><span className="skeleton-line short" /></div>}
        {error && <ErrorState error={error} onRetry={() => setReloadKey((n) => n + 1)} />}
        {!loading && !error && items.length === 0 && <EmptyState title="Chưa có chuyến nào" text="Các chuyến thuê của bạn sẽ xuất hiện tại đây." />}
        <div className="wal-list cust-list ev-stagger">
          {items.map((item) => (
            <button type="button" className="hist-item" key={item.id} onClick={() => setOpenId(item.id)}>
              <span className="hist-item-main">
                <strong>{item.vehicle_name || vehicleNames[String(item.vehicle_id)] || item.vehicle_id}</strong>
                <small>{formatDateTime(item.created_at)} · {stationNames[String(item.pickup_station_id)] || `#${item.pickup_station_id}`}</small>
              </span>
              <StatusBadge status={item.status} />
              <span className="wal-row-amount">{formatMoney(item.total_price)} <Icon name="chevronRight" size={16} /></span>
            </button>
          ))}
        </div>
        <Pagination
          page={page}
          totalPages={totalPages}
          total={meta.total}
          label="chuyến"
          onPrev={() => setPage((n) => n - 1)}
          onNext={() => setPage((n) => n + 1)}
        />
      </section>
      {openId && <RentalDetail rentalId={openId} onClose={close} stationNames={stationNames} vehicleNames={vehicleNames} />}
    </div>
  );
}
