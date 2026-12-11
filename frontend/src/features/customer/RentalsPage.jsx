import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { useSubmit } from '../../lib/useSubmit.js';
import { invalidateRentals, invalidateWallet, useRentals, useWallet } from '../../lib/customerResources.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { Overlay } from '../../lib/overlay.jsx';
import StationMap from '../map/StationMap.jsx';
import { directionsUrlForStation, fetchAllStations, fetchStationById, fetchStationPage, fetchVehiclesForStation, photoForVehicle } from '../catalog/stationCatalog.js';
import { requiredBalanceForVehicle } from '../catalog/vehiclePricing.js';
import { formatDistance, haversine, toLatLng } from '../map/mapUtils.js';
import { Photo } from '../../lib/primitives.jsx';
import { HoldCountdown, InvoiceSummary, StatusBadge } from './shared.jsx';
import { RETURN_CHECKLIST_STEPS, buildQuoteBreakdown, estimateFareVnd, estimateRangeKm, formatElapsedClock, isIncidentRentalStatus, labelForRentalStatus, messageForRentalError, selectActiveRental, stepIndexForStatus, useHoldCountdown } from './rentalLifecycle.js';

function ReturnFlow({ rental, onQuote, initialStationId = null }) {
  const [selected, setSelected] = useState(null);
  const [quote, setQuote] = useState(null);
  const listRef = useRef(null);
  const stationsQuery = useAsync(
    async ({ signal }) => (await fetchStationPage({ hasReturnSpace: true, pageSize: 100, signal })).data,
    [],
  );
  const stations = stationsQuery.data ?? [];

  // Preselect the station confirmed in the return Alert Dialog, if any.
  useEffect(() => {
    if (selected || !initialStationId) return;
    const match = stations.find((station) => String(station.id) === String(initialStationId));
    if (match) setSelected(match);
  }, [initialStationId, selected, stations]);

  const pick = (station) => {
    setSelected(station);
    setQuote(null);
    const node = listRef.current?.querySelector(`[data-station="${station.id}"]`);
    node?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  const form = useSubmit(
    () => api.requestReturnQuote(rental.id, { return_station_id: String(selected.id) }),
    {
      onSuccess: ({ data }) => {
        setQuote(data);
        onQuote?.(data);
      },
      messageForError: (error, fields) => Object.values(fields).join(' ') || error?.message || 'Không lấy được báo giá.',
    },
  );
  const busy = form.busy;
  const displayMessage = form.formError || (stationsQuery.error ? stationsQuery.error?.message || 'Không tải được trạm trả.' : '');

  const askQuote = () => {
    if (!selected) return undefined;
    return form.submit();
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
    <InvoiceSummary invoice={invoice}>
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
  const [busy, setBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnConfirmOpen, setReturnConfirmOpen] = useState(false);
  const [confirmStationId, setConfirmStationId] = useState(null);
  const [returnStationId, setReturnStationId] = useState(null);
  const [checklist, setChecklist] = useState(RETURN_CHECKLIST_STEPS.map(() => false));
  // Lock/horn have no customer endpoint on the server (rentals API exposes
  // reserve/cancel/quote/GPS only), so this toggle only records the rider's
  // own reminder on this device — the UI says so wherever it appears.
  const [lockedLocal, setLockedLocal] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [quickCode, setQuickCode] = useState(['', '', '', '', '', '']);
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickFeedback, setQuickFeedback] = useState(null);
  const quickRefs = useRef([]);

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

  // Live clock for the in-trip timer/fare; 1s tick only while a trip runs.
  const tripStatus = rental?.status;
  useEffect(() => {
    if (tripStatus !== 'IN_RENT' && tripStatus !== 'RETURN_PENDING') return undefined;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [tripStatus]);

  // Vehicle detail (battery/model) and GPS trail are best-effort telemetry:
  // the rental contract itself carries neither, so failures render as "—".
  const vehicleDetailQuery = useAsync(
    ({ signal }) => api.vehicle(rental.vehicle_id, { signal }),
    [rental?.vehicle_id],
    { enabled: Boolean(rental?.vehicle_id) },
  );
  const vehicleDetail = vehicleDetailQuery.data ?? null;

  const gpsLatestQuery = useAsync(
    ({ signal }) => api.getGpsLatest(rental.id, { signal }),
    [rental?.id],
    { enabled: Boolean(rental?.id) && (tripStatus === 'IN_RENT' || tripStatus === 'RETURN_PENDING') },
  );
  const gpsPoint = gpsLatestQuery.data?.point ?? null;
  const currentPosition = gpsPoint && Number.isFinite(Number(gpsPoint.latitude)) && Number.isFinite(Number(gpsPoint.longitude))
    ? [Number(gpsPoint.latitude), Number(gpsPoint.longitude)]
    : toLatLng(origin);

  const gpsHistoryQuery = useAsync(
    ({ signal }) => api.getGpsHistory(rental.id, { page: 1, page_size: 100 }, { signal }),
    [rental?.id],
    { enabled: Boolean(rental?.id) && (tripStatus === 'IN_RENT' || tripStatus === 'RETURN_PENDING') },
  );
  const gpsDistanceMeters = useMemo(() => {
    const points = Array.isArray(gpsHistoryQuery.data) ? gpsHistoryQuery.data : [];
    let total = 0;
    let prev = null;
    let counted = false;
    points.forEach((point) => {
      const lat = Number(point?.latitude);
      const lng = Number(point?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const cursor = [lat, lng];
      if (prev) {
        const step = haversine(prev, cursor);
        if (step != null) { total += step; counted = true; }
      }
      prev = cursor;
    });
    return counted ? total : null;
  }, [gpsHistoryQuery.data]);

  // Nearest valid return stations for the drop-off rail + return dialog.
  const returnStationsQuery = useAsync(
    ({ signal }) => fetchStationPage({ hasReturnSpace: true, pageSize: 100, signal }).then((page) => page.data),
    [],
    { enabled: tripStatus === 'IN_RENT' || tripStatus === 'RETURN_PENDING' },
  );
  const nearestReturnStations = useMemo(() => {
    const stations = (returnStationsQuery.data ?? [])
      .filter((station) => Number(station.available_spaces ?? 0) > 0)
      .map((station) => ({ station, distanceMeters: currentPosition ? haversine(currentPosition, toLatLng(station)) : null }))
      .sort((a, b) => {
        if (a.distanceMeters == null && b.distanceMeters == null) return 0;
        if (a.distanceMeters == null) return 1;
        if (b.distanceMeters == null) return -1;
        return a.distanceMeters - b.distanceMeters;
      });
    return stations.slice(0, 3);
  }, [returnStationsQuery.data, currentPosition]);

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
  const requiredBalance = requiredBalanceForVehicle(selectedVehicle);
  const walletAmount = walletBalance != null ? Number(walletBalance) : null;
  const insufficientForDeposit = requiredBalance != null && walletAmount != null && walletAmount < requiredBalance;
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
      const conflict = messageForRentalError(error);
      setMessage({
        text: `${conflict.message}${conflict.href ? ' ' : ''}`,
        link: conflict.href || null,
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

  const startMs = rental?.actual_start_time ? Date.parse(rental.actual_start_time) : NaN;
  const elapsedSeconds = Number.isFinite(startMs)
    ? Math.max(0, Math.floor((nowMs - startMs) / 1000))
    : (rental?.elapsed_seconds ?? null);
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
  const holdCountdown = useHoldCountdown(
    status === 'RESERVED' ? rental?.expires_at : null,
    { onExpired: () => { invalidateRentals(); invalidateWallet(); } },
  );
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

  const toggleLockLocal = () => {
    setLockedLocal((value) => !value);
    setMessage({
      text: lockedLocal
        ? 'Đã ghi nhớ: xe đang mở khóa trên app. Khóa cổ xe bằng chìa trên xe khi rời xe.'
        : 'Đã ghi nhớ: hãy tạm khóa cổ xe bằng chìa khóa trên xe. App chưa điều khiển khóa từ xa được.',
      tone: 'success',
    });
  };

  const honk = () => {
    setMessage({
      text: 'Xe chưa hỗ trợ bấm còi từ xa qua app. Hãy nhìn biển số/mã xe quanh trạm hoặc mở bản đồ để xác định vị trí xe.',
      tone: 'success',
    });
  };

  const openReturnConfirm = () => {
    setConfirmStationId(nearestReturnStations[0]?.station?.id ?? null);
    setReturnConfirmOpen(true);
  };

  const confirmReturnStation = () => {
    if (!confirmStation) return;
    setReturnStationId(confirmStation.id);
    setReturnConfirmOpen(false);
    setReturnOpen(true);
  };

  // Quick unlock beside the scooter: resolve the 6-character plate/QR code to
  // a vehicle, then hand off to the existing 30-minute hold below. There is
  // no direct-unlock endpoint, so nothing is started/charged here.
  const submitQuickCode = async (event) => {
    event.preventDefault();
    const code = quickCode.join('').trim();
    if (code.length < 6 || quickBusy) return;
    setQuickBusy(true);
    setQuickFeedback(null);
    try {
      const data = await api.vehicle(code);
      const vehicle = data?.data ?? data;
      if (!vehicle?.id) throw new Error('NOT_FOUND');
      setSelectedVehicleId(String(vehicle.id));
      if (vehicle.current_station_id) setStationId(String(vehicle.current_station_id));
      setQuickFeedback({
        tone: 'success',
        text: `Đã tìm thấy ${vehicle.name || 'xe'}${vehicle.model ? ` (${vehicle.model})` : ''}${vehicle.battery_percent != null ? ` · Pin ${vehicle.battery_percent}%` : ''}. Kiểm tra mục “Xác nhận giữ xe” bên dưới rồi bấm giữ xe 30 phút để bắt đầu.`,
      });
    } catch {
      setQuickFeedback({ tone: 'error', text: 'Không tìm thấy xe với mã này. Kiểm tra lại 6 ký tự trên biển số/QR hoặc tìm xe trên bản đồ.' });
    } finally {
      setQuickBusy(false);
    }
  };

  const onQuickDigit = (index, value) => {
    const cleaned = value.replace(/[^0-9a-zA-Z]/g, '');
    if (!cleaned) {
      setQuickCode((current) => current.map((digit, i) => (i === index ? '' : digit)));
      return;
    }
    const chars = cleaned.slice(0, 6 - index).split('');
    setQuickCode((current) => current.map((digit, i) => {
      const offset = i - index;
      return offset >= 0 && offset < chars.length ? chars[offset] : digit;
    }));
    const next = Math.min(5, index + chars.length);
    quickRefs.current[next]?.focus();
  };

  const onQuickKeyDown = (index, event) => {
    if (event.key === 'Backspace' && !quickCode[index] && index > 0) {
      quickRefs.current[index - 1]?.focus();
    }
  };
  const activeHold = status === 'RESERVED';
  const inRent = status === 'IN_RENT' || status === 'RETURN_PENDING';

  if (loading) return (
    <div className="customer-page rent-page" role="status" aria-label="Đang tải chuyến xe">
      <div className="rent-card"><span className="skeleton-line" style={{ width: '40%' }} /><span className="skeleton-line short" /><span className="skeleton-line" style={{ width: '70%' }} /></div>
    </div>
  );

  return (
    <div className="customer-page rent-page">
      <header className="customer-page-head rent-head">
        <div className="rent-head-copy">
          <h1>Thuê xe & chuyến đi</h1>
          <p>Theo dõi hành trình trực tiếp, điều khiển khóa xe và hoàn tất trả xe tại trạm</p>
        </div>
        <Link className="btn btn-outline rent-head-support" to={supportHref}>
          <Icon name="alert" size={16} /> Báo cáo sự cố
        </Link>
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
        <>
        <section className="rent-card rent-idle-card">
          <div className="state-block rent-empty">
            <span className="state-icon"><Icon name="bike" size={22} /></span>
            <p className="state-title">Chưa có chuyến đi nào</p>
            <p className="state-text">Đứng cạnh xe? Nhập mã 6 ký tự trên biển số hoặc QR để mở khóa nhanh, hoặc tìm xe trên bản đồ.</p>
          </div>
          <form className="rent-quick-form" onSubmit={submitQuickCode}>
            <span className="rent-quick-label" id="rent-quick-label">Mã xe 6 ký tự</span>
            <div className="rent-otp" role="group" aria-labelledby="rent-quick-label">
              {quickCode.map((digit, index) => (
                <input
                  key={index}
                  ref={(node) => { quickRefs.current[index] = node; }}
                  value={digit}
                  onChange={(event) => onQuickDigit(index, event.target.value)}
                  onKeyDown={(event) => onQuickKeyDown(index, event)}
                  onPaste={(event) => {
                    event.preventDefault();
                    onQuickDigit(0, event.clipboardData.getData('text'));
                  }}
                  inputMode="text"
                  autoComplete={index === 0 ? 'one-time-code' : 'off'}
                  aria-label={`Ký tự mã xe thứ ${index + 1}`}
                  maxLength={index === 0 ? 6 : 1}
                />
              ))}
            </div>
            {quickFeedback && (
              <p className={`rent-alert ${quickFeedback.tone === 'success' ? 'is-success' : ''}`} role={quickFeedback.tone === 'error' ? 'alert' : 'status'}>
                {quickFeedback.text}
              </p>
            )}
            <div className="rent-inline-actions rent-quick-actions">
              <button type="submit" className="rent-primary" disabled={quickCode.join('').length < 6 || quickBusy}>
                {quickBusy ? 'Đang tìm xe…' : 'Mở khóa bắt đầu đi'}
              </button>
              <Link className="btn btn-outline" to="/app/map"><Icon name="pin" size={16} /> Tìm xe trên bản đồ</Link>
            </div>
          </form>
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
          <button type="button" className="rent-primary rent-sticky-cta" disabled={!targetVehicle || !pickupStation || busy} onClick={reserve}>
            {busy ? 'Đang giữ xe…' : 'Giữ xe 30 phút'}
          </button>
        </section>
        </>
      )}

      {activeHold && (
        <section className="rent-card rent-reserved-card">
          <div className="rent-status-row">
            <span className="badge badge-warning rent-hold-badge" role="timer" aria-live="polite">
              Đang giữ xe • Còn {holdCountdown.label ?? '—'}
            </span>
            <span className="rent-muted">Giữ xe 30 phút</span>
          </div>
          <HoldCountdown variant="timer" expiresAt={rental.expires_at} onExpired={() => { invalidateRentals(); invalidateWallet(); }} />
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
            <button
              type="button"
              className="rent-primary"
              onClick={() => setMessage({ text: 'Hãy đến trạm nhận xe và gặp nhân viên tại quầy để bàn giao, mở khóa và bắt đầu tính giờ.', tone: 'success' })}
            >
              <Icon name="key" size={16} /> Mở khóa bắt đầu đi
            </button>
            <button type="button" className="rent-secondary" onClick={() => setCancelOpen(true)}>Hủy giữ xe</button>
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

            <div className="rent-battery">
              <div className="rent-battery-head">
                <span className="rent-battery-label"><Icon name="battery" size={16} /> Pin</span>
                <span>
                  {batteryPercent != null
                    ? `${batteryPercent}% Pin • Ước tính còn ${rangeKm} km`
                    : 'Chưa có dữ liệu pin'}
                </span>
              </div>
              <div
                className="rent-meter"
                role="meter"
                aria-label="Dung lượng pin"
                aria-valuemin="0"
                aria-valuemax="100"
                aria-valuenow={batteryPercent ?? undefined}
              >
                <span className="rent-meter-fill" style={{ width: `${Math.min(100, Math.max(0, batteryPercent ?? 0))}%` }} />
              </div>
            </div>

            {status === 'IN_RENT' && (
              <>
                <div className="rent-controls">
                  <button type="button" className="rent-primary" onClick={toggleLockLocal} aria-pressed={lockedLocal}>
                    <Icon name="key" size={16} /> {lockedLocal ? 'Mở khóa xe' : 'Tạm khóa xe'}
                  </button>
                  <button type="button" className="btn btn-outline" onClick={honk}>
                    <Icon name="messageCircle" size={16} /> Bấm còi tìm xe
                  </button>
                  <button type="button" className="btn btn-outline" onClick={openReturnConfirm}>
                    <Icon name="pin" size={16} /> Trả xe tại trạm
                  </button>
                </div>
                <p className="rent-muted rent-controls-note">
                  Lưu ý: máy chủ chưa hỗ trợ khóa/còi từ xa — trạng thái khóa chỉ được ghi nhớ trên thiết bị này, hãy khóa cổ xe bằng chìa khóa trên xe.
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

      {isIncidentRentalStatus(status) && (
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

      <Overlay open={returnConfirmOpen} onClose={() => setReturnConfirmOpen(false)} label="Xác nhận trả xe tại trạm">
        <div className="rent-confirm rent-return-dialog">
          <h2>Xác nhận trả xe tại trạm</h2>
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
          <div className="rent-inline-actions">
            <button type="button" className="rent-secondary" onClick={() => setReturnConfirmOpen(false)}>Để sau</button>
            <button
              type="button"
              className="rent-primary"
              disabled={!confirmStation || !checklistDone}
              onClick={confirmReturnStation}
            >
              Xác nhận trạm trả & xem báo giá
            </button>
          </div>
        </div>
      </Overlay>

      {returnOpen && rental && (
        <ReturnFlow rental={rental} onQuote={rentalsQuery.reload} initialStationId={returnStationId} />
      )}
    </div>
  );
}
