import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { invalidateRentals, invalidateWallet, useRentals, useWallet } from '../../lib/customerResources.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { Overlay } from '../../lib/overlay.jsx';
import StationMap from '../map/StationMap.jsx';
import { directionsUrlForStation, fetchAllStations, fetchStationById, fetchStationPage, fetchVehiclesForStation } from '../catalog/stationCatalog.js';
import { toLatLng } from '../map/mapUtils.js';
import { StatusBadge } from './shared.jsx';
import { buildQuoteBreakdown, isIncidentRentalStatus, labelForRentalStatus, selectActiveRental, stepIndexForStatus, useHoldCountdown } from './rentalLifecycle.js';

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
  // onExpired re-syncs real status from server, never guesses.
  const { label, isUrgent } = useHoldCountdown(rental.expires_at, { onExpired });

  return (
    <div className={`rent-hold-timer ${isUrgent ? 'is-urgent' : ''}`}>
      <span>Thời gian giữ xe còn lại</span>
      <strong role="timer" aria-live="polite">{label ?? '—'}</strong>
    </div>
  );
}

function ReturnFlow({ rental, onQuote }) {
  const [selected, setSelected] = useState(null);
  const [quote, setQuote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const listRef = useRef(null);
  const stationsQuery = useAsync(
    async ({ signal }) => (await fetchStationPage({ hasReturnSpace: true, pageSize: 100, signal })).data,
    [],
  );
  const stations = stationsQuery.data ?? [];
  const displayMessage = message || (stationsQuery.error ? stationsQuery.error?.message || 'Không tải được trạm trả.' : '');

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
      const fields = error?.fieldErrors ?? {};
      const fieldText = Object.values(fields).join(' ');
      setMessage(fieldText || error?.message || 'Không lấy được báo giá.');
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
      {displayMessage && <p className="rent-alert" role="alert">{displayMessage}</p>}
      {quote && (
        <div className="rent-quote" role="status">
          <h3>Báo giá từ máy chủ</h3>
          {quote.quote_expires_at && <p className="rent-muted">Hiệu lực đến {formatDateTime(quote.quote_expires_at)}</p>}
          <dl>
            {buildQuoteBreakdown(quote).map((item) => (
              <div key={item.key} className={item.kind === 'total' ? 'rent-total' : undefined}>
                <dt>{item.label}{item.key === 'rental_fee' && quote.elapsed_seconds !== undefined ? ` (${Math.round(quote.elapsed_seconds / 60)} phút)` : ''}</dt>
                <dd>{formatMoney(item.amount)}</dd>
              </div>
            ))}
          </dl>
          <p className="rent-muted">Nhân viên STAFF/MANAGER sẽ tiếp nhận xe và quyết toán. Khách hàng không tự xác nhận trả xe theo hợp đồng API.</p>
        </div>
      )}
    </div>
  );
}

function InvoiceView({ rental }) {
  const invoiceQuery = useAsync(({ signal }) => api.getInvoice(rental.id, { signal }), [rental.id]);
  const invoice = invoiceQuery.data ?? null;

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
  const [stationId, setStationId] = useState(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState(null);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);

  const rentalsQuery = useRentals();
  const rentalsList = rentalsQuery.data ?? [];
  // With ?vehicleId= the user is starting a new rental: a terminal rental must not block the hold form.
  const rental = selectActiveRental(rentalsList)
    || (vehicleId ? null : rentalsList[0] || null);
  const loading = rentalsQuery.loading && rentalsQuery.data == null;

  useEffect(() => {
    const timer = setInterval(() => { rentalsQuery.reload(); }, 15000);
    return () => clearInterval(timer);
  }, [rentalsQuery.reload]);

  const originQuery = useAsync(
    ({ signal }) => fetchStationById(rental?.pickup_station_id, { signal }),
    [rental?.pickup_station_id],
    { enabled: Boolean(rental?.pickup_station_id) },
  );
  const origin = originQuery.loading ? null : originQuery.data ?? null;
  const directionsUrl = directionsUrlForStation(origin);

  // Preselection is best-effort: a failed load just leaves the pickers manual.
  const vehicleQuery = useAsync(
    ({ signal }) => api.vehicle(vehicleId, { signal }),
    [vehicleId, !rental],
    { enabled: !rental && Boolean(vehicleId) },
  );
  useEffect(() => {
    const data = vehicleQuery.data;
    if (data?.current_station_id) setStationId(String(data.current_station_id));
    if (data?.id) setSelectedVehicleId(String(data.id));
  }, [vehicleQuery.data]);

  // Booking-form catalogs are best-effort loads; failures leave the pickers empty/manual.
  const stationsQuery = useAsync(
    ({ signal }) => fetchAllStations({ signal }),
    [!rental, vehicleId],
    { enabled: !rental && Boolean(vehicleId) },
  );
  const stations = stationsQuery.data ?? [];

  const walletQuery = useWallet({ enabled: !rental });
  const walletBalance = walletQuery.data?.balance ?? null;

  const stationVehiclesQuery = useAsync(
    ({ signal }) => fetchVehiclesForStation(stationId, { signal }),
    [stationId, !rental],
    { enabled: !rental && Boolean(stationId) },
  );
  const vehicles = stationVehiclesQuery.loading ? [] : stationVehiclesQuery.data ?? [];

  const targetVehicle = vehicleId || selectedVehicleId;
  const pickupStation = stationId || rental?.pickup_station_id;
  const selectedVehicle = vehicles.find((v) => String(v.id) === String(targetVehicle)) || null;
  const depositAmount = selectedVehicle?.deposit_amount != null ? Number(selectedVehicle.deposit_amount) : null;
  const walletAmount = walletBalance != null ? Number(walletBalance) : null;
  const insufficientForDeposit = depositAmount != null && walletAmount != null && walletAmount < depositAmount;
  const displayMessage = message ?? (rentalsQuery.error
    ? { text: rentalsQuery.error?.message || 'Không tải được chuyến xe.', tone: 'error' }
    : null);

  const reserve = async () => {
    if (!targetVehicle || !pickupStation || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const data = await api.createRental(
        { vehicle_id: String(targetVehicle), pickup_station_id: String(pickupStation) },
        { scope: `rental:${targetVehicle}` },
      );
      invalidateRentals();
      invalidateWallet();
      setMessage({ text: 'Đã giữ xe 30 phút. Vui lòng đến trạm nhận xe.', tone: 'success' });
    } catch (error) {
      const conflict = CONFLICT_MESSAGES[error?.code];
      const fields = error?.fieldErrors || {};
      const fieldText = Object.values(fields).join(' ');
      setMessage({
        text: conflict ? `${conflict[0]}${conflict[1] ? ' ' : ''}` : (fieldText || error?.message || 'Không giữ được xe.'),
        link: conflict?.[1] || null,
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!rental || busy) return;
    setBusy(true);
    try {
      await api.cancelRental(rental.id);
      setCancelOpen(false);
      invalidateRentals();
      invalidateWallet();
    } catch (error) {
      setMessage({ text: error?.message || 'Không hủy được lượt giữ.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const status = rental?.status;
  const stepIndex = stepIndexForStatus(status);
  const activeHold = status === 'RESERVED';
  const inRent = status === 'IN_RENT' || status === 'RETURN_PENDING';

  if (loading) return (
    <div className="customer-page rent-page" role="status" aria-label="Đang tải chuyến xe">
      <div className="rent-card"><span className="skeleton-line" style={{ width: '40%' }} /><span className="skeleton-line short" /><span className="skeleton-line" style={{ width: '70%' }} /></div>
    </div>
  );

  return (
    <div className="customer-page rent-page">
      <header className="customer-page-head">
        <h1>Thuê xe & chuyến đang đi</h1>
        <p>Giữ xe 30 phút, theo dõi chuyến đi và xem báo giá trả xe từ máy chủ</p>
      </header>
      <ol className="rent-steps" aria-label="Tiến trình thuê xe">
        {['Giữ xe', 'Đang đi', 'Trả xe', 'Hóa đơn'].map((label, index) => (
          <li key={label} className={index < stepIndex ? 'is-done' : index === stepIndex ? 'is-active' : ''}>{label}</li>
        ))}
      </ol>

      {displayMessage && (
        <div className={`rent-alert ${displayMessage.tone === 'success' ? 'is-success' : ''}`} role={displayMessage.tone === 'error' ? 'alert' : 'status'}>
          {displayMessage.text}
          {displayMessage.link && <Link to={displayMessage.link}>Xử lý tại đây</Link>}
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
              {stationId && vehicles.length === 0 && (
                <p className="rent-muted">Trạm này hiện không có xe khả dụng. Chọn trạm khác ở trên hoặc mở bản đồ để xem trạm còn xe.</p>
              )}
              <Link className="rent-secondary" to="/app/map">Chọn xe trên bản đồ</Link>
            </>
          )}
          {(walletAmount != null || depositAmount != null) && (
            <p className="rent-muted rent-balance-line">
              {walletAmount != null && <>Số dư ví: <strong>{formatMoney(walletAmount)}</strong></>}
              {depositAmount != null && <> · Tiền cọc xe này: <strong>{formatMoney(depositAmount)}</strong></>}
              {insufficientForDeposit && (
                <> — số dư chưa đủ tiền cọc. <Link to="/app/wallet">Nạp tiền tại Ví</Link></>
              )}
            </p>
          )}
          <button type="button" className="rent-primary rent-sticky-cta" disabled={!targetVehicle || !pickupStation || busy} onClick={reserve}>
            {busy ? 'Đang giữ xe…' : 'Giữ xe 30 phút'}
          </button>
        </section>
      )}

      {activeHold && (
        <section className="rent-card">
          <h2>Đang giữ xe</h2>
          <HoldTimer rental={rental} onExpired={() => { invalidateRentals(); invalidateWallet(); }} />
          <p className="rent-muted">Mã chuyến: <strong>{rental.id}</strong> · Xe: {rental.vehicle_name || rental.vehicle_id}</p>
          <p className="rent-muted">Trạng thái: {labelForRentalStatus(status)}</p>
          {directionsUrl && (
            <a className="rent-direction" href={directionsUrl} target="_blank" rel="noopener noreferrer">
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
            <h2>{labelForRentalStatus(status)}</h2>
            <p className="rent-muted">Mã chuyến: <strong>{rental.id}</strong> · Bắt đầu: {formatDateTime(rental.actual_start_time)}</p>
            {rental.elapsed_seconds !== undefined && <p>Thời gian đã đi: {Math.round(rental.elapsed_seconds / 60)} phút</p>}
          </section>
          {status === 'IN_RENT' && (
            <button type="button" className="rent-primary rent-trip-cta" onClick={() => setReturnOpen(true)}>Trả xe</button>
          )}
          {status === 'RETURN_PENDING' && (
            <p className="rent-muted">Đã gửi yêu cầu trả xe. Chờ nhân viên tiếp nhận và quyết toán.</p>
          )}
        </>
      )}

      {isIncidentRentalStatus(status) && (
        <section className="rent-card rent-incident-card" role="alert">
          <StatusBadge status={status} />
          <h2>Chuyến xe đang có sự cố</h2>
          <p className="rent-muted">
            Mã chuyến: <strong>{rental.id}</strong>. Bạn tạm thời không thể tạo lượt thuê mới cho đến khi hồ sơ sự cố được giải quyết.
            Nghĩa vụ bồi thường (nếu có) được nhân viên chốt và quyết toán ngoài hệ thống theo quy trình, và không có khoản nào bị tự động trừ ví của bạn tại đây.
          </p>
          <div className="rent-inline-actions">
            <Link className="rent-primary" to="/app/support">Liên hệ Hỗ trợ về hồ sơ này</Link>
            <Link className="rent-secondary" to="/app/history">Xem lịch sử chuyến</Link>
          </div>
        </section>
      )}
      {status === 'CLOSED_INCIDENT' && (
        <section className="rent-card">
          <StatusBadge status={status} />
          <h2>Hồ sơ sự cố đã đóng</h2>
          <p className="rent-muted">Chuyến cũ đã được giải quyết. Bạn có thể thuê xe mới nếu đáp ứng điều kiện ví và giấy tờ.</p>
          <Link className="rent-primary" to="/app/map">Chọn xe trên bản đồ</Link>
        </section>
      )}

      {status === 'COMPLETED' && <InvoiceView rental={rental} />}
      {(status === 'CANCELLED' || status === 'EXPIRED') && (
        <section className="rent-card">
          <h2>{labelForRentalStatus(status)}</h2>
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

      {returnOpen && rental && <ReturnFlow rental={rental} onQuote={rentalsQuery.reload} />}
    </div>
  );
}
