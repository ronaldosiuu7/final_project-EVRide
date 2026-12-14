import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { Overlay } from '../../lib/overlay.jsx';
import { clearIdempotencyKey, getIdempotencyKey } from '../../lib/idempotency.js';
import StationMap from '../map/StationMap.jsx';
import { toLatLng } from '../map/mapUtils.js';

const STATUS_LABELS = {
  RESERVED: 'Đang giữ xe', IN_RENT: 'Đang thuê', RETURN_PENDING: 'Chờ nhân viên tiếp nhận',
  COMPLETED: 'Hoàn tất', CANCELLED: 'Đã hủy', EXPIRED: 'Hết hạn giữ',
  STOLEN: 'Sự cố', INCIDENT_PENDING: 'Sự cố chờ xử lý', CLOSED_INCIDENT: 'Sự cố đã đóng',
};

const CONFLICT_MESSAGES = {
  VEHICLE_UNAVAILABLE: ['Xe vừa được người khác giữ. Chọn xe khác.', '/app/map'],
  ACTIVE_RENTAL_EXISTS: ['Bạn đang có chuyến chưa giải quyết.', null],
  VERIFIED_CCCD_REQUIRED: ['Cần giấy tờ đã xác minh để thuê xe.', '/app/profile'],
  INSUFFICIENT_BALANCE: ['Số dư ví không đủ để giữ xe.', '/app/wallet'],
  WALLET_UNAVAILABLE: ['Ví của bạn không khả dụng.', '/app/wallet'],
  STATION_UNAVAILABLE: ['Trạm nhận xe hiện không hoạt động.', '/app/map'],
  STATION_FULL: ['Trạm nhận xe đã đầy.', '/app/map'],
};

function HoldTimer({ rental, onExpired }) {
  const [remaining, setRemaining] = useState(null);
  const expiredRef = useRef(false);
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;

  useEffect(() => {
    expiredRef.current = false;
    const tick = () => {
      const expires = Date.parse(rental.expires_at || '');
      if (!Number.isFinite(expires)) { setRemaining(null); return; }
      const left = Math.max(0, expires - Date.now());
      setRemaining(left);
      if (left === 0 && !expiredRef.current) {
        expiredRef.current = true;
        onExpiredRef.current?.(); // re-sync real status from server, never guess
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [rental.id, rental.expires_at]);

  const totalSeconds = Math.floor((remaining ?? 0) / 1000);
  const text = remaining === null
    ? '—'
    : `${String(Math.floor(totalSeconds / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`;

  return (
    <div className={`rent-hold-timer ${remaining !== null && remaining < 300000 ? 'is-urgent' : ''}`}>
      <span>Thời gian giữ xe còn lại</span>
      <strong role="timer" aria-live="polite">{text}</strong>
      {rental.remaining_hold_seconds !== undefined && <small>Theo máy chủ: {rental.remaining_hold_seconds}s</small>}
    </div>
  );
}

function GpsDemo({ rental, origin, onMove }) {
  const [active, setActive] = useState(false);
  const [position, setPosition] = useState(null);
  const [route, setRoute] = useState([]);
  const timerRef = useRef(null);

  useEffect(() => () => { if (timerRef.current) clearInterval(timerRef.current); }, []);

  const toggle = () => {
    if (active) {
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
      setActive(false);
      return;
    }
    const start = toLatLng(origin) || [21.0285, 105.8542];
    setPosition(start);
    setRoute([start]);
    setActive(true);
    let step = 0;
    timerRef.current = setInterval(() => {
      step += 1;
      const next = [start[0] + step * 0.00035, start[1] + step * 0.00045];
      setPosition(next);
      setRoute((current) => [...current, next]);
      onMove?.(next);
    }, 1200);
  };

  return (
    <div className="rent-gps">
      <div className="rent-gps-head">
        <div><strong>GPS demo chuyến đi</strong><p>Mô phỏng di chuyển trên bản đồ. Backend chỉ nhận GPS từ STAFF/MANAGER.</p></div>
        <button type="button" className={active ? 'is-active' : ''} onClick={toggle}>
          <Icon name={active ? 'close' : 'route'} size={16} /> {active ? 'Tắt mô phỏng' : 'Bật mô phỏng'}
        </button>
      </div>
      {position && <p className="rent-muted">Tọa độ hiện tại: {position[0].toFixed(5)}, {position[1].toFixed(5)}</p>}
      <StationMap mode="tracking" originStation={origin} currentPosition={position} routePoints={route} height="320px" />
    </div>
  );
}

function ReturnFlow({ rental, onQuote }) {
  const [stations, setStations] = useState([]);
  const [selected, setSelected] = useState(null);
  const [quote, setQuote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const listRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    api.stations({ has_return_space: true, page: 1, page_size: 100 }, { signal: controller.signal })
      .then(({ data }) => setStations(data || []))
      .catch((error) => { if (error?.name !== 'AbortError') setMessage(error.message || 'Không tải được trạm trả.'); });
    return () => controller.abort();
  }, []);

  const pick = (station) => {
    setSelected(station);
    setQuote(null);
    const node = listRef.current?.querySelector(`[data-station="${station.id}"]`);
    node?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  const askQuote = async () => {
    if (!selected || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const { data } = await api.requestReturnQuote(rental.id, { return_station_id: String(selected.id) });
      setQuote(data);
      onQuote?.(data);
    } catch (error) {
      setMessage(error?.message || 'Không lấy được báo giá.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rent-return">
      <h3>Chọn trạm trả xe</h3>
      <p className="rent-muted">Chọn bằng pin trên bản đồ hoặc trong danh sách — hai chiều đồng bộ.</p>
      <StationMap
        stations={stations}
        mode="return"
        selectedId={selected?.id}
        onSelectStation={pick}
        focusPosition={selected ? toLatLng(selected) : null}
        height="340px"
      />
      <div className="rent-return-list ev-stagger" ref={listRef}>
        {stations.map((station) => (
          <button
            type="button"
            data-station={station.id}
            key={station.id}
            className={String(selected?.id) === String(station.id) ? 'is-active' : ''}
            onClick={() => pick(station)}
          >
            <span><strong>{station.name}</strong><small>{station.address}</small></span>
            <span className="rent-slots">{station.available_spaces ?? 0} chỗ trả</span>
          </button>
        ))}
      </div>
      <button type="button" className="rent-primary" disabled={!selected || busy} onClick={askQuote}>
        {busy ? 'Đang báo giá…' : 'Xem báo giá trả xe'}
      </button>
      {message && <p className="rent-alert" role="alert">{message}</p>}
      {quote && (
        <div className="rent-quote" role="status">
          <h3>Báo giá từ máy chủ</h3>
          {quote.quote_expires_at && <p className="rent-muted">Hiệu lực đến {formatDateTime(quote.quote_expires_at)}</p>}
          <dl>
            <div><dt>Phí thuê {quote.elapsed_seconds !== undefined ? `(${Math.round(quote.elapsed_seconds / 60)} phút)` : ''}</dt><dd>{formatMoney(quote.rental_fee)}</dd></div>
            <div><dt>Giảm giá</dt><dd>{formatMoney(quote.discount_amount)}</dd></div>
            <div><dt>Tiền cọc đã giữ</dt><dd>{formatMoney(quote.deposit_held)}</dd></div>
            <div><dt>Cọc cấn trừ</dt><dd>{formatMoney(quote.deposit_applied)}</dd></div>
            <div><dt>Tiền thu thêm</dt><dd>{formatMoney(quote.additional_payment)}</dd></div>
            <div><dt>Hoàn cọc</dt><dd>{formatMoney(quote.deposit_refund)}</dd></div>
            <div className="rent-total"><dt>Tổng cần thanh toán</dt><dd>{formatMoney(quote.total_amount)}</dd></div>
          </dl>
          <p className="rent-muted">Nhân viên STAFF/MANAGER sẽ tiếp nhận xe và quyết toán. Khách hàng không tự xác nhận trả xe theo hợp đồng API.</p>
        </div>
      )}
    </div>
  );
}

function InvoiceView({ rental }) {
  const [invoice, setInvoice] = useState(null);
  useEffect(() => {
    let active = true;
    api.getInvoice(rental.id).then(({ data }) => { if (active) setInvoice(data); }).catch(() => { if (active) setInvoice(null); });
    return () => { active = false; };
  }, [rental.id]);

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
      <div className="rent-inline-actions">
        <Link className="rent-primary" to={`/app/history?rentalId=${encodeURIComponent(String(rental.id))}`}>Đánh giá chuyến đi</Link>
        <Link className="rent-secondary" to="/app">Về tổng quan</Link>
      </div>
    </div>
  );
}

export default function RentalsPage() {
  const [searchParams] = useSearchParams();
  const vehicleId = searchParams.get('vehicleId');
  const [stations, setStations] = useState([]);
  const [stationId, setStationId] = useState(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState(null);
  const [vehicles, setVehicles] = useState([]);
  const [rental, setRental] = useState(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [origin, setOrigin] = useState(null);
  const [movingPosition, setMovingPosition] = useState(null);
  const [routePoints, setRoutePoints] = useState([]);

  const reload = useCallback(() => {
    api.getRentals({ page: 1, page_size: 20 }, { signal: undefined })
      .then(({ data }) => {
        const active = (data || []).find((item) => ['RESERVED', 'IN_RENT', 'RETURN_PENDING'].includes(item.status));
        // With ?vehicleId= the user is starting a new rental: a terminal rental must not block the hold form.
        setRental(active || (vehicleId ? null : (data || [])[0] || null));
        setLoading(false);
      })
      .catch((error) => { setMessage(error?.message || 'Không tải được chuyến xe.'); setLoading(false); });
  }, [vehicleId]);

  useEffect(() => {
    reload();
    const timer = setInterval(reload, 15000);
    return () => clearInterval(timer);
  }, [reload]);

  useEffect(() => {
    if (!rental) return;
    api.station(rental.pickup_station_id).then(({ data }) => setOrigin(data)).catch(() => setOrigin(null));
  }, [rental?.pickup_station_id]);

  useEffect(() => {
    if (rental || !vehicleId) return;
    const controller = new AbortController();
    api.vehicle(vehicleId, { signal: controller.signal })
      .then(({ data }) => {
        if (data?.current_station_id) setStationId(String(data.current_station_id));
        if (data?.id) setSelectedVehicleId(String(data.id));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [rental, vehicleId]);

  useEffect(() => {
    if (rental || !vehicleId) return;
    const controller = new AbortController();
    api.stations({ page: 1, page_size: 100 }, { signal: controller.signal })
      .then(({ data }) => setStations(data || []))
      .catch(() => {});
    return () => controller.abort();
  }, [rental, vehicleId]);

  useEffect(() => {
    if (rental || !stationId) return;
    const controller = new AbortController();
    api.stationVehicles(stationId, undefined, { signal: controller.signal })
      .then(({ data }) => setVehicles(data || []))
      .catch(() => {});
    return () => controller.abort();
  }, [rental, stationId]);

  const targetVehicle = vehicleId || selectedVehicleId;
  const pickupStation = stationId || rental?.pickup_station_id;

  const reserve = async () => {
    if (!targetVehicle || !pickupStation || busy) return;
    setBusy(true);
    setMessage(null);
    const key = getIdempotencyKey('rental', String(targetVehicle));
    try {
      const { data } = await api.createRental({ vehicle_id: String(targetVehicle), pickup_station_id: String(pickupStation) }, key);
      clearIdempotencyKey('rental', String(targetVehicle));
      setRental(data);
      setMessage({ text: 'Đã giữ xe 30 phút. Vui lòng đến trạm nhận xe.', tone: 'success' });
    } catch (error) {
      const conflict = CONFLICT_MESSAGES[error?.code];
      setMessage({ text: conflict ? `${conflict[0]}${conflict[1] ? ' ' : ''}` : (error?.message || 'Không giữ được xe.'), link: conflict?.[1] || null, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!rental || busy) return;
    setBusy(true);
    const key = getIdempotencyKey('cancel', String(rental.id));
    try {
      await api.cancelRental(rental.id, key);
      clearIdempotencyKey('cancel', String(rental.id));
      setCancelOpen(false);
      setRental(null);
      reload();
    } catch (error) {
      setMessage({ text: error?.message || 'Không hủy được lượt giữ.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const status = rental?.status;
  const stepIndex = status === 'RESERVED' ? 0 : status === 'IN_RENT' ? 1 : status === 'RETURN_PENDING' ? 2 : status === 'COMPLETED' ? 3 : -1;
  const activeHold = status === 'RESERVED';
  const inRent = status === 'IN_RENT' || status === 'RETURN_PENDING';

  if (loading) return <div className="customer-page"><p className="rent-muted">Đang tải chuyến xe…</p></div>;

  return (
    <div className="customer-page rent-page">
      <header className="customer-page-head">
        <h1>Thuê xe & chuyến đang đi</h1>
        <p>Giữ xe 30 phút, theo dõi chuyến đi và xem báo giá trả xe từ máy chủ.</p>
      </header>
      <ol className="rent-steps" aria-label="Tiến trình thuê xe">
        {['Giữ xe', 'Đang đi', 'Trả xe', 'Hóa đơn'].map((label, index) => (
          <li key={label} className={index < stepIndex ? 'is-done' : index === stepIndex ? 'is-active' : ''}>{label}</li>
        ))}
      </ol>

      {message && (
        <div className={`rent-alert ${message.tone === 'success' ? 'is-success' : ''}`} role={message.tone === 'error' ? 'alert' : 'status'}>
          {message.text}
          {message.link && <Link to={message.link}>Xử lý tại đây</Link>}
        </div>
      )}

      {!rental && (
        <section className="rent-card">
          <h2>Xác nhận giữ xe</h2>
          {vehicleId && <p className="rent-muted">Xe đã chọn: <strong>{vehicleId}</strong></p>}
          {!vehicleId && (
            <>
              <p className="rent-muted">Chọn trạm rồi xe, hoặc mở bản đồ để chọn xe trực tiếp.</p>
              <div className="rent-station-picker">
                {stations.map((station) => (
                  <button type="button" key={station.id} className={String(stationId) === String(station.id) ? 'is-active' : ''} onClick={() => setStationId(station.id)}>
                    <strong>{station.name}</strong><small>{station.address} · {station.available_vehicle_count ?? 0} xe</small>
                  </button>
                ))}
              </div>
              {vehicles.map((vehicle) => (
                <button type="button" key={vehicle.id} className={`rent-vehicle-option ${String(selectedVehicleId) === String(vehicle.id) ? 'is-active' : ''}`} onClick={() => setSelectedVehicleId(vehicle.id)} disabled={vehicle.status !== 'AVAILABLE'}>
                  {vehicle.name} · PIN {vehicle.battery_percent}%
                </button>
              ))}
              <Link className="rent-secondary" to="/app/map">Chọn xe trên bản đồ</Link>
            </>
          )}
          <button type="button" className="rent-primary" disabled={!targetVehicle || !pickupStation || busy} onClick={reserve}>
            {busy ? 'Đang giữ xe…' : 'Giữ xe 30 phút'}
          </button>
        </section>
      )}

      {activeHold && (
        <section className="rent-card">
          <h2>Đang giữ xe</h2>
          <HoldTimer rental={rental} onExpired={reload} />
          <p className="rent-muted">Mã chuyến: <strong>{rental.id}</strong> · Xe: {rental.vehicle_name || rental.vehicle_id}</p>
          <p className="rent-muted">Trạng thái: {STATUS_LABELS[status] || status}</p>
          {origin && (
            <a className="rent-direction" href={`https://www.google.com/maps/dir/?api=1&destination=${toLatLng(origin)?.join(',')}`} target="_blank" rel="noopener noreferrer">
              <Icon name="route" size={16} /> Chỉ đường tới trạm nhận
            </a>
          )}
          <p className="rent-muted">Nhân viên STAFF/MANAGER sẽ bàn giao xe và bắt đầu tính giờ theo hợp đồng API.</p>
          <div className="rent-inline-actions">
            <button type="button" className="rent-secondary" onClick={() => setCancelOpen(true)}>Hủy giữ xe</button>
          </div>
        </section>
      )}

      {inRent && (
        <>
          <section className="rent-card">
            <h2>{STATUS_LABELS[status] || status}</h2>
            <p className="rent-muted">Mã chuyến: <strong>{rental.id}</strong> · Bắt đầu: {formatDateTime(rental.actual_start_time)}</p>
            {rental.elapsed_seconds !== undefined && <p>Thời gian đã đi: {Math.round(rental.elapsed_seconds / 60)} phút</p>}
          </section>
          <GpsDemo
            rental={rental}
            origin={origin}
            onMove={(position) => { setMovingPosition(position); setRoutePoints((current) => [...current, position]); }}
          />
          {status === 'IN_RENT' && (
            <button type="button" className="rent-primary" onClick={() => setReturnOpen(true)}>Trả xe</button>
          )}
          {status === 'RETURN_PENDING' && (
            <p className="rent-muted">Đã gửi yêu cầu trả xe. Chờ nhân viên tiếp nhận và quyết toán.</p>
          )}
        </>
      )}

      {status === 'COMPLETED' && <InvoiceView rental={rental} />}
      {(status === 'CANCELLED' || status === 'EXPIRED') && (
        <section className="rent-card">
          <h2>{STATUS_LABELS[status] || status}</h2>
          <p className="rent-muted">Chuyến này đã kết thúc. Chọn xe khác để tiếp tục.</p>
          <Link className="rent-primary" to="/app/map">Chọn xe trên bản đồ</Link>
        </section>
      )}

      <Overlay open={cancelOpen} onClose={() => setCancelOpen(false)} label="Xác nhận hủy giữ xe">
        <div className="rent-confirm">
          <h2>Hủy lượt giữ xe?</h2>
          <p>Lượt giữ sẽ bị hủy và xe quay lại danh sách có thể thuê.</p>
          <div className="rent-inline-actions">
            <button type="button" className="rent-secondary" onClick={() => setCancelOpen(false)}>Giữ lại</button>
            <button type="button" className="rent-primary" onClick={cancel} disabled={busy}>Xác nhận hủy</button>
          </div>
        </div>
      </Overlay>

      {returnOpen && rental && <ReturnFlow rental={rental} onQuote={reload} />}
      {movingPosition && <span className="sr-only" aria-hidden="true">{movingPosition.join(',')}{routePoints.length}</span>}
    </div>
  );
}
