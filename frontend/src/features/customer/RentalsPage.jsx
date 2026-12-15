import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, captureIdentity, isSameIdentity } from '../../lib/api.js';
import { useSubmit } from '../../lib/useSubmit.js';
import { invalidateForEvent, useDocuments, useInvoice, useRentals, useWallet } from '../../lib/customerResources.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import StationMap from '../map/StationMap.jsx';
import { directionsUrlForStation, photoForVehicle, sortStationsByDistance } from '../catalog/stationCatalog.js';
import { useAllStations, useStationById, useStationPage, useVehicleDetail, useVehiclesForStation } from '../catalog/useCatalog.js';
import { formatDistance, haversine, toLatLng } from '../map/mapUtils.js';
import { BatteryMeter, Photo } from '../../lib/primitives.jsx';
import { ConfirmShell, HoldCountdown, InvoiceSummary, PageHead, StatusBadge } from './shared.jsx';
import { buildQuoteBreakdown, deriveRequiredBalance, estimateFareVnd } from '../../lib/billing.js';
import { resolveStatus } from '../../lib/statusVocabulary.js';
import { RETURN_CHECKLIST_STEPS, estimateRangeKm, formatElapsedClock, messageForRentalError, phaseForStatus, selectActiveRental, stepIndexForStatus, useLiveRideClock } from './rentalLifecycle.js';
import { useLiveTelemetry } from './useLiveTelemetry.js';
import { AsyncView } from './listShell.jsx';
import { reserveBlockReason } from './reserveGate.js';
import ReturnFlow from './ReturnFlow.jsx';

function InvoiceView({ rental }) {
  const invoiceQuery = useInvoice(rental.id);
  const invoice = invoiceQuery.data ?? null;

  return (
    <InvoiceSummary invoice={invoice} loading={invoiceQuery.loading}>
      <div className="rent-inline-actions">
        <Link className="rent-primary" to={`/app/history?rentalId=${encodeURIComponent(String(rental.id))}`}>Đánh giá chuyến đi</Link>
        <Link className="rent-secondary" to="/app">Về tổng quan</Link>
      </div>
    </InvoiceSummary>
  );
}

export default function RentalsPage() {
  const [searchParams] = useSearchParams();
  const vehicleId = searchParams.get('vehicleId');
  const [stationId, setStationId] = useState(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState(null);
  const [message, setMessage] = useState(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnConfirmOpen, setReturnConfirmOpen] = useState(false);
  const [confirmStationId, setConfirmStationId] = useState(null);
  const [returnStationId, setReturnStationId] = useState(null);
  const [checklist, setChecklist] = useState(RETURN_CHECKLIST_STEPS.map(() => false));
  const identityRef = useRef(null);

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

  const originQuery = useStationById(rental?.pickup_station_id);
  const origin = originQuery.loading ? null : originQuery.data ?? null;
  const directionsUrl = directionsUrlForStation(origin);

  const phase = phaseForStatus(rental?.status);

  // Vehicle detail (battery/model) and GPS trail are best-effort telemetry:
  // the rental contract itself carries neither, so failures render as "—".
  const vehicleDetailQuery = useVehicleDetail(rental?.vehicle_id);
  const vehicleDetail = vehicleDetailQuery.data ?? null;

  // GPS latest+trail polling lives in useLiveTelemetry (15s tick while
  // rolling); the minimap and return distances consume its fresh position.
  const { gpsPoint, currentPosition, gpsDistanceMeters } = useLiveTelemetry(rental, {
    fallbackPosition: toLatLng(origin),
  });

  // Nearest valid return stations for the drop-off rail + return dialog.
  const returnStationsQuery = useStationPage({ filter: { hasReturnSpace: true }, pageSize: 100, enabled: phase === 'rolling' });
  const nearestReturnStations = useMemo(() => {
    const withSpace = (returnStationsQuery.data ?? [])
      .filter((station) => Number(station.available_spaces ?? 0) > 0);
    return sortStationsByDistance(withSpace, currentPosition)
      .slice(0, 3)
      .map((station) => ({
        station,
        distanceMeters: currentPosition ? haversine(currentPosition, toLatLng(station)) : null,
      }));
  }, [returnStationsQuery.data, currentPosition]);

  // Preselection is best-effort: a failed load just leaves the pickers manual.
  const vehicleQuery = useVehicleDetail(vehicleId, { enabled: !rental });
  useEffect(() => {
    const data = vehicleQuery.data;
    if (data?.current_station_id) setStationId(String(data.current_station_id));
    if (data?.id) setSelectedVehicleId(String(data.id));
  }, [vehicleQuery.data]);

  // Booking-form catalogs are best-effort loads; failures leave the pickers empty/manual.
  const stationsQuery = useAllStations({ enabled: !rental && Boolean(vehicleId) });
  const stations = stationsQuery.data ?? [];

  const walletQuery = useWallet({ enabled: !rental });
  const documentsQuery = useDocuments({ enabled: !rental });
  const walletBalance = walletQuery.data?.balance ?? null;

  const stationVehiclesQuery = useVehiclesForStation(stationId, { enabled: !rental });
  const vehicles = stationVehiclesQuery.loading ? [] : stationVehiclesQuery.data ?? [];

  const targetVehicle = vehicleId || selectedVehicleId;
  const pickupStation = stationId || rental?.pickup_station_id;
  const selectedVehicle = vehicles.find((v) => String(v.id) === String(targetVehicle)) || null;
  const depositAmount = selectedVehicle?.deposit_amount != null ? Number(selectedVehicle.deposit_amount) : null;
  const requiredBalance = deriveRequiredBalance({
    depositAmount: selectedVehicle?.deposit_amount,
    first30MinutesPrice: selectedVehicle?.first_30_minutes_price,
  });
  const walletAmount = walletBalance != null ? Number(walletBalance) : null;
  const insufficientForDeposit = requiredBalance != null && walletAmount != null && walletAmount < requiredBalance;
  const reserveForm = useSubmit(
    async () => {
      await api.createRental(
        { vehicle_id: String(targetVehicle), pickup_station_id: String(pickupStation) },
        { scope: `rental:${targetVehicle}` },
      );
      if (!isSameIdentity(identityRef.current)) { setMessage({ text: 'Phiên đăng nhập đã thay đổi. Vui lòng thử lại.', tone: 'error' }); return; }
      invalidateForEvent('rental-created');
      setMessage({ text: 'Đã giữ xe 30 phút. Vui lòng đến trạm nhận xe.', tone: 'success' });
    },
    {
      messageForError: (error) => {
        if (!isSameIdentity(identityRef.current)) { setMessage({ text: 'Phiên đăng nhập đã thay đổi. Vui lòng thử lại.', tone: 'error' }); return null; }
        const conflict = messageForRentalError(error);
        // Known conflicts render through `message` (they carry a follow-up
        // link); suppress the plain form error for those.
        if (conflict.href || error?.code) {
          setMessage({ text: conflict.message, link: conflict.href || null, tone: 'error' });
          return null;
        }
        return conflict.message;
      },
    },
  );
  const cancelForm = useSubmit(
    async () => {
      if (!isSameIdentity(identityRef.current)) { setMessage({ text: 'Phiên đăng nhập đã thay đổi. Vui lòng thử lại.', tone: 'error' }); return; }
      await api.cancelRental(rental.id);
      if (!isSameIdentity(identityRef.current)) { setMessage({ text: 'Phiên đăng nhập đã thay đổi. Vui lòng thử lại.', tone: 'error' }); return; }
      setCancelOpen(false);
      invalidateForEvent('rental-cancelled');
    },
    { messageForError: () => (!isSameIdentity(identityRef.current) ? 'Phiên đăng nhập đã thay đổi. Vui lòng thử lại.' : undefined) },
  );
  const displayMessage = message
    ?? (reserveForm.formError ? { text: reserveForm.formError, tone: 'error' }
      : cancelForm.formError ? { text: cancelForm.formError, tone: 'error' }
        : rentalsQuery.error
          ? { text: rentalsQuery.error?.message || 'Không tải được chuyến xe.', tone: 'error' }
          : null);

  const reserve = () => {
    if (!targetVehicle || !pickupStation) return undefined;
    setMessage(null);
    // Same pre-gate as the map sheet (reserveGate.js): blocks on loaded
    // KYC/wallet data only, before the submit ever reaches the server.
    const blocked = reserveBlockReason({
      documents: documentsQuery.data,
      walletBalance,
      requiredBalance,
    });
    if (blocked) {
      setMessage({ text: blocked.text, link: blocked.href, tone: 'error' });
      return undefined;
    }
    identityRef.current = captureIdentity();
    return reserveForm.submit();
  };

  const cancel = () => cancelForm.submit();

  const status = rental?.status;
  const stepIndex = stepIndexForStatus(status);

  const elapsedSeconds = useLiveRideClock(rental);
  const elapsedClock = formatElapsedClock(elapsedSeconds);
  const estimatedFare = estimateFareVnd(
    {
      first30MinutesPrice: rental?.first_30_minutes_price_snapshot,
      extraMinutePrice: rental?.extra_minute_price_snapshot,
    },
    elapsedSeconds ?? undefined,
  );
  const batteryPercent = vehicleDetail?.battery_percent != null ? Number(vehicleDetail.battery_percent) : null;
  const rangeKm = estimateRangeKm(batteryPercent ?? undefined);
  const vehicleTitle = [rental?.vehicle_model_snapshot || vehicleDetail?.model, rental?.vehicle_name || vehicleDetail?.name]
    .filter(Boolean)
    .join(' • ') || 'EVRide';
  const supportHref = rental?.vehicle_id
    ? `/app/support?vehicleId=${encodeURIComponent(String(rental.vehicle_id))}&rentalId=${encodeURIComponent(String(rental.id))}`
    : (vehicleId ? `/app/support?vehicleId=${encodeURIComponent(String(vehicleId))}` : '/app/support');
  const checklistDone = checklist.every(Boolean);
  const confirmStation = nearestReturnStations.find((item) => String(item.station.id) === String(confirmStationId))?.station
    || nearestReturnStations[0]?.station
    || null;

  const toggleChecklist = (index) => {
    setChecklist((current) => current.map((done, i) => (i === index ? !done : done)));
  };

  const openReturnConfirm = () => {
    identityRef.current = captureIdentity();
    setConfirmStationId(nearestReturnStations[0]?.station?.id ?? null);
    setReturnConfirmOpen(true);
  };

  const confirmReturnStation = () => {
    if (!confirmStation) return;
    if (!isSameIdentity(identityRef.current)) { setMessage({ text: 'Phiên đăng nhập đã thay đổi. Vui lòng thử lại.', tone: 'error' }); return; }
    setReturnStationId(confirmStation.id);
    setReturnConfirmOpen(false);
    setReturnOpen(true);
  };

  const activeHold = phase === 'hold';
  const inRent = phase === 'rolling';

  return (
    <AsyncView
      loading={loading}
      error={rentalsQuery.error}
      hasData={rentalsQuery.data != null}
      onRetry={() => rentalsQuery.reload()}
      skeleton={(
        <div className="customer-page rent-page" role="status" aria-label="Đang tải chuyến xe">
          <div className="rent-card"><span className="skeleton-line" style={{ width: '40%' }} /><span className="skeleton-line short" /><span className="skeleton-line" style={{ width: '70%' }} /></div>
        </div>
      )}
    >
    <div className="customer-page rent-page">
      <PageHead
        className="customer-page-head rent-head"
        copyClassName="rent-head-copy"
        title="Thuê xe & chuyến đi"
        sub="Theo dõi hành trình trực tiếp và hoàn tất trả xe tại trạm"
        actions={(
          <Link className="btn btn-outline rent-head-support" to={supportHref}>
            <Icon name="alert" size={16} /> Báo cáo sự cố
          </Link>
        )}
      />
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
        <>
        <section className="rent-card rent-idle-card">
          <div className="state-block rent-empty">
            <span className="state-icon"><Icon name="bike" size={22} /></span>
            <p className="state-title">Chưa có chuyến đi nào</p>
            <p className="state-text">Tìm xe trên bản đồ trạm để giữ xe ngay, hoặc chọn trạm và xe bên dưới.</p>
          </div>
          <div className="rent-inline-actions">
            <Link className="btn btn-outline" to="/app/map"><Icon name="pin" size={16} /> Tìm xe trên bản đồ</Link>
          </div>
        </section>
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
              {requiredBalance != null && <> · Cần tối thiểu (cọc + block thuê đầu): <strong>{formatMoney(requiredBalance)}</strong></>}
              {insufficientForDeposit && (
                <> — số dư chưa đủ cọc và block thuê đầu. <Link to="/app/wallet">Nạp tiền tại Ví</Link></>
              )}
            </p>
          )}
          <button type="button" className="rent-primary rent-sticky-cta" disabled={!targetVehicle || !pickupStation || reserveForm.busy} onClick={reserve}>
            {reserveForm.busy ? 'Đang giữ xe…' : 'Giữ xe 30 phút'}
          </button>
        </section>
        </>
      )}

      {activeHold && (
        <section className="rent-card rent-reserved-card">
          <div className="rent-status-row">
            <span className="badge badge-warning rent-hold-badge" role="timer" aria-live="polite">
              Đang giữ xe
            </span>
            <span className="rent-muted">Giữ xe 30 phút</span>
          </div>
          <HoldCountdown variant="timer" expiresAt={rental.expires_at} onExpired={() => invalidateForEvent('rental-expired')} />
          <div className="rent-vehicle-id">
            <Photo className="rent-vehicle-photo" src={photoForVehicle(vehicleDetail || rental.vehicle_id)} alt={vehicleTitle} ratio="4 / 3" />
            <div className="rent-vehicle-copy">
              <h2>{vehicleTitle}</h2>
              <p className="rent-muted">Mã chuyến: <strong>{rental.id}</strong> · Xe #{rental.vehicle_id}</p>
            </div>
          </div>
          <p className="rent-muted rent-pickup-address">
            <Icon name="pin" size={16} /> Nhận xe tại: <strong>{origin?.name || 'Trạm EVRide'}</strong>
            {origin?.address ? ` · ${origin.address}` : ''}
          </p>
          {directionsUrl && (
            <a className="rent-direction" href={directionsUrl} target="_blank" rel="noopener noreferrer">
              <Icon name="route" size={16} /> Chỉ đường tới trạm nhận
            </a>
          )}
          <p className="rent-muted">Nhân viên STAFF/MANAGER sẽ bàn giao xe và bắt đầu tính giờ theo hợp đồng API — app chưa tự mở khóa được.</p>
          <div className="rent-inline-actions">
            <button type="button" className="rent-primary" disabled title="Nhân viên tại trạm sẽ bàn giao và mở khóa xe cho bạn">
              <Icon name="key" size={16} /> Mở khóa tại trạm khi nhận xe
            </button>
            <button type="button" className="rent-secondary" onClick={() => { identityRef.current = captureIdentity(); setCancelOpen(true); }}>Hủy giữ xe</button>
          </div>
        </section>
      )}

      {inRent && (
        <div className="rent-active-grid">
          <section className="rent-card rent-live-card" aria-label="Chuyến đi đang diễn ra">
            <div className="rent-status-row">
              <span className="badge badge-success rent-live-pill">
                <span className="rent-live-dot" aria-hidden="true" />
                {status === 'RETURN_PENDING' ? 'Chờ tiếp nhận trả xe' : 'Đang trong chuyến đi'}
              </span>
              <span className="rent-muted">Thời gian thực</span>
            </div>
            <div className="rent-vehicle-id">
              <Photo className="rent-vehicle-photo" src={photoForVehicle(vehicleDetail || rental.vehicle_id)} alt={vehicleTitle} ratio="4 / 3" />
              <div className="rent-vehicle-copy">
                <h2>{vehicleTitle}</h2>
                <p className="rent-muted">Mã chuyến: <strong>{rental.id}</strong> · Xe #{rental.vehicle_id}</p>
                <p className="rent-muted">Bắt đầu: {formatDateTime(rental.actual_start_time)}</p>
              </div>
            </div>

            <div className="rent-telemetry" aria-label="Thông số chuyến đi trực tiếp">
              <div className="rent-telemetry-cell">
                <span>Thời gian</span>
                <strong className="rent-telemetry-time" role="timer" aria-live="off">{elapsedClock ?? '—'}</strong>
              </div>
              <div className="rent-telemetry-cell">
                <span>Quãng đường</span>
                <strong>
                  {gpsDistanceMeters != null
                    ? `${(gpsDistanceMeters / 1000).toFixed(1).replace('.', ',')} km`
                    : '—'}
                </strong>
                {gpsDistanceMeters == null && <small>Chưa có dữ liệu GPS</small>}
              </div>
              <div className="rent-telemetry-cell">
                <span>Tạm tính</span>
                <strong>{estimatedFare != null ? formatMoney(estimatedFare) : '—'}</strong>
                <small>Ước tính theo bảng giá đã khóa</small>
              </div>
            </div>

            {batteryPercent != null ? (
              <div className="rent-battery">
                <BatteryMeter batteryPercent={batteryPercent} label={batteryPercent} />
                {rangeKm != null && <span className="rent-muted">Ước tính còn {rangeKm} km</span>}
              </div>
            ) : <p className="rent-muted">Chưa có dữ liệu pin</p>}

            {status === 'IN_RENT' && (
              <>
                <div className="rent-controls">
                  <button type="button" className="btn btn-outline" onClick={openReturnConfirm}>
                    <Icon name="pin" size={16} /> Trả xe tại trạm
                  </button>
                </div>
                <p className="rent-muted rent-controls-note">
                  Lưu ý: ứng dụng chưa hỗ trợ khóa/còi xe từ xa — hãy khóa cổ xe bằng chìa khóa trên xe khi rời xe.
                </p>
              </>
            )}
            {status === 'RETURN_PENDING' && (
              <p className="rent-muted">Đã gửi yêu cầu trả xe. Chờ nhân viên tiếp nhận và quyết toán.</p>
            )}

            <div className="rent-checklist">
              <h3>Quy trình trả xe tại trạm</h3>
              <div className="rent-checklist-steps">
                {RETURN_CHECKLIST_STEPS.map((step, index) => (
                  <label key={step} className="rent-checklist-step">
                    <input type="checkbox" checked={checklist[index]} onChange={() => toggleChecklist(index)} />
                    <span>{step}</span>
                  </label>
                ))}
              </div>
              <p className="rent-muted">Hoàn tất 3 bước trước khi xác nhận trả xe tại trạm.</p>
            </div>
          </section>

          <div className="rent-side-column">
            <section className="rent-card rent-map-card" aria-label="Bản đồ hành trình">
              <h2>Hành trình hiện tại</h2>
              <div className="rent-minimap">
                <StationMap
                  stations={nearestReturnStations.map((item) => item.station)}
                  mode="return"
                  userPosition={currentPosition}
                  focusPosition={currentPosition}
                  height="240px"
                />
              </div>
              <p className="rent-muted">
                {gpsPoint
                  ? `Vị trí GPS cập nhật ${formatDateTime(gpsPoint.recorded_at)}`
                  : 'Chưa có điểm GPS — hiển thị theo trạm nhận xe.'}
              </p>
            </section>

            <section className="rent-card rent-nearest-card" aria-label="Trạm trả xe gần nhất">
              <h2>Trạm trả xe gần nhất</h2>
              {nearestReturnStations.length === 0 && (
                <p className="rent-muted">Chưa tải được trạm còn chỗ trả. Mở bản đồ để xem tất cả trạm.</p>
              )}
              <ul className="rent-nearest-list">
                {nearestReturnStations.map(({ station, distanceMeters }) => (
                  <li key={station.id}>
                    <span className="rent-availability-dot" style={{ background: 'var(--pin-high)' }} aria-hidden="true" />
                    <span className="rent-nearest-main">
                      <strong>{station.name}</strong>
                      <small>
                        {distanceMeters != null ? `Cách ${formatDistance(distanceMeters)}` : station.address}
                        {` • Còn ${station.available_spaces ?? 0} chỗ trống`}
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
              <Link className="rent-map-link" to="/app/map">Xem tất cả trạm trên bản đồ →</Link>
            </section>
          </div>
        </div>
      )}

      {phase === 'incident' && (
        <section className="rent-card rent-incident-card" role="alert">
          <StatusBadge status={status} />
          <h2>Chuyến xe đang có sự cố</h2>
          <p className="rent-muted">
            Mã chuyến: <strong>{rental.id}</strong>. Bạn tạm thời không thể tạo lượt thuê mới cho đến khi hồ sơ sự cố được giải quyết.
            Nghĩa vụ bồi thường (nếu có) được nhân viên chốt và quyết toán ngoài hệ thống theo quy trình, và không có khoản nào bị tự động trừ ví của bạn tại đây.
          </p>
          <div className="rent-inline-actions">
            <Link className="rent-primary" to={supportHref}>Liên hệ Hỗ trợ về hồ sơ này</Link>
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
          <h2>{resolveStatus('rental', status).label}</h2>
          <p className="rent-muted">Chuyến này đã kết thúc. Chọn xe khác để tiếp tục.</p>
          <Link className="rent-primary" to="/app/map">Chọn xe trên bản đồ</Link>
        </section>
      )}

      <ConfirmShell
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        label="Xác nhận hủy giữ xe"
        title="Hủy lượt giữ xe?"
        actions={(
          <>
            <button type="button" className="rent-secondary" onClick={() => setCancelOpen(false)}>Giữ lại</button>
            <button type="button" className="rent-primary" onClick={cancel} disabled={cancelForm.busy}>{cancelForm.busy ? 'Đang hủy…' : 'Xác nhận hủy'}</button>
          </>
        )}
      >
        <p>Lượt giữ sẽ bị hủy và xe quay lại danh sách có thể thuê.</p>
      </ConfirmShell>

      <ConfirmShell
        open={returnConfirmOpen}
        onClose={() => setReturnConfirmOpen(false)}
        label="Xác nhận trả xe tại trạm"
        title="Xác nhận trả xe tại trạm"
        className="rent-return-dialog"
        actions={(
          <>
            <button type="button" className="rent-secondary" onClick={() => setReturnConfirmOpen(false)}>Để sau</button>
            <button
              type="button"
              className="rent-primary"
              disabled={!confirmStation || !checklistDone}
              onClick={confirmReturnStation}
            >
              Xác nhận trạm trả & xem báo giá
            </button>
          </>
        )}
      >
          <dl className="rent-return-summary">
            <div><dt>Thời gian chuyến đi</dt><dd>{elapsedClock ?? '—'}</dd></div>
            <div><dt>Tạm tính</dt><dd>{estimatedFare != null ? formatMoney(estimatedFare) : '—'}</dd></div>
            <div><dt>Trạm trả xe</dt><dd>{confirmStation ? `${confirmStation.name}${confirmStation.address ? ` · ${confirmStation.address}` : ''}` : 'Chưa có trạm còn chỗ'}</dd></div>
          </dl>
          <p className="rent-muted">
            Số cuối được chốt bằng báo giá trả xe từ máy chủ; nhân viên trạm sẽ tiếp nhận xe và quyết toán.
          </p>
          {nearestReturnStations.length > 0 && (
            <div className="rent-return-stations" role="radiogroup" aria-label="Chọn trạm trả xe">
              {nearestReturnStations.map(({ station, distanceMeters }) => (
                <label key={station.id} className="rent-return-station">
                  <input
                    type="radio"
                    name="return-station"
                    checked={String(confirmStation?.id) === String(station.id)}
                    onChange={() => setConfirmStationId(station.id)}
                  />
                  <span>
                    <strong>{station.name}</strong>
                    <small>{distanceMeters != null ? `Cách ${formatDistance(distanceMeters)} • ` : ''}Còn {station.available_spaces ?? 0} chỗ trống</small>
                  </span>
                </label>
              ))}
            </div>
          )}
          <p className="rent-muted">
            {checklistDone
              ? 'Đã hoàn thành quy trình trả xe tại trạm.'
              : 'Hãy tick đủ 3 bước trong “Quy trình trả xe tại trạm” trước khi tiếp tục.'}
          </p>
      </ConfirmShell>

      {returnOpen && rental && (
        <ReturnFlow rental={rental} onQuote={rentalsQuery.reload} initialStationId={returnStationId} stations={returnStationsQuery.data ?? []} />
      )}
    </div>
    </AsyncView>
  );
}
