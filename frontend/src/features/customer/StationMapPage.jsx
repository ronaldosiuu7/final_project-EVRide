import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAsync } from '../../lib/useAsync.js';
import { useDocuments, useWallet } from '../../lib/customerResources.js';
import { formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { Overlay } from '../../lib/overlay.jsx';
import { useVehicleGate } from '../../lib/vehicleGate.js';
import {
  applyStationFilter,
  directionsUrlForStation,
  fetchAllStations,
  fetchAllVehicles,
  fetchVehiclesForStation,
  normalizeText,
  photoForVehicle,
  searchStationsByText,
  sortStationsByDistance,
} from '../catalog/stationCatalog.js';
import { requiredBalanceForVehicle } from '../catalog/vehiclePricing.js';
import StationMap from '../map/StationMap.jsx';
import { formatDistance, haversine, toLatLng } from '../map/mapUtils.js';

// Customer "Bản đồ trạm": same catalog/map primitives as the public explorer,
// presented inside the fixed customer shell (sidebar + topbar come from
// CustomerLayout and are intentionally untouched here).
//
// Filter semantics against the real fleet contract (backend fleet.py has no
// per-station battery/charging flag):
// - "Pin > 80%" → station has an AVAILABLE vehicle with battery_percent > 80.
// - "Trạm sạc" → station still has a free bay (available_spaces > 0), i.e. a
//   charging/return spot is actually usable right now.

const FILTERS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'pin80', label: 'Pin > 80%' },
  { key: 'nearest', label: 'Gần nhất' },
  { key: 'charging', label: 'Trạm sạc' },
];

function walkingMinutes(meters) {
  if (meters == null || !Number.isFinite(meters)) return null;
  return Math.max(1, Math.round(meters / 80)); // ~80 m/min walking pace
}

export default function StationMapPage() {
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState('all');
  const [selectedId, setSelectedId] = useState(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState(null);
  const [userPosition, setUserPosition] = useState(null);
  const [focusPosition, setFocusPosition] = useState(null);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState('');
  const [alert, setAlert] = useState(null);
  const searchRef = useRef(null);

  const chooseVehicle = useVehicleGate();
  const walletQuery = useWallet();
  const documentsQuery = useDocuments();
  const walletBalance = walletQuery.data?.balance ?? null;
  const documents = documentsQuery.data ?? null;
  const kycVerified = documents != null && documents.some((doc) => doc.verified_status === 'VERIFIED');

  const stationsQuery = useAsync(({ signal }) => fetchAllStations({ signal }), []);
  const stations = stationsQuery.data ?? [];

  // Fleet-wide sweep powers only the "Pin > 80%" station filter.
  const allVehiclesQuery = useAsync(({ signal }) => fetchAllVehicles({ signal }), []);
  const highBatteryStationIds = useMemo(() => {
    const ids = new Set();
    (allVehiclesQuery.data ?? []).forEach((vehicle) => {
      if (vehicle.status === 'AVAILABLE' && Number(vehicle.battery_percent) > 80 && vehicle.current_station_id != null) {
        ids.add(String(vehicle.current_station_id));
      }
    });
    return ids;
  }, [allVehiclesQuery.data]);

  const vehiclesQuery = useAsync(
    ({ signal }) => fetchVehiclesForStation(selectedId, { signal }),
    [selectedId],
    { enabled: Boolean(selectedId) },
  );
  const vehicles = vehiclesQuery.loading ? [] : vehiclesQuery.data ?? [];

  // ⌘K / Ctrl+K focuses the floating search (the kbd hint advertises this).
  useEffect(() => {
    const onKeyDown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const visibleStations = useMemo(() => {
    // Canonical text search; it returns [] for an empty normalized term, so
    // keep the unfiltered list when the query normalizes to ''.
    let list = normalizeText(query) ? searchStationsByText(stations, query) : stations;
    if (activeFilter === 'pin80') {
      // Genuine divergence from the canonical predicate: pin80 is a
      // fleet-level join (a station with an AVAILABLE vehicle over 80%
      // battery, above), which stationFilterPredicate cannot express from
      // station counts alone. Without fleet data yet, fall back to the
      // canonical has-available-vehicles predicate (previous behavior).
      list = allVehiclesQuery.data
        ? list.filter((station) => highBatteryStationIds.has(String(station.id)))
        : applyStationFilter(list, { hasAvailableVehicles: true });
    } else if (activeFilter === 'charging') {
      list = applyStationFilter(list, { hasReturnSpace: true });
    }
    // Canonical nearest-sort takes the user position as its reference and
    // leaves the order unchanged when there is none (previous behavior).
    if (activeFilter === 'nearest') {
      list = sortStationsByDistance(list, userPosition);
    }
    return list;
  }, [stations, query, activeFilter, userPosition, highBatteryStationIds, allVehiclesQuery.data]);

  const selectedStation = stations.find((station) => String(station.id) === String(selectedId)) || null;
  const availableVehicles = vehicles.filter((vehicle) => vehicle.status === 'AVAILABLE');
  const selectableVehicles = availableVehicles.length ? availableVehicles : vehicles;
  const selectedVehicle = selectableVehicles.find((v) => String(v.id) === String(selectedVehicleId))
    || selectableVehicles[0]
    || null;
  const selectedDistance = selectedStation && userPosition
    ? haversine(userPosition, toLatLng(selectedStation))
    : null;
  const walkMinutes = walkingMinutes(selectedDistance);
  const directionsUrl = directionsUrlForStation(selectedStation);
  const battery = selectedVehicle ? Number(selectedVehicle.battery_percent) : null;
  const batteryClamped = battery != null && Number.isFinite(battery)
    ? Math.min(100, Math.max(0, Math.round(battery)))
    : null;

  // Default to the first rentable scooter whenever the station's fleet loads.
  useEffect(() => {
    setSelectedVehicleId(selectableVehicles[0]?.id ?? null);
    // selectableVehicles is derived from the query result for this station.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, vehiclesQuery.data]);

  const selectStation = (station) => {
    setSelectedId(station.id);
    setSelectedVehicleId(null);
    const latlng = toLatLng(station);
    if (latlng) setFocusPosition(latlng);
  };

  const locateUser = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoError('Trình duyệt không hỗ trợ định vị. Bản đồ vẫn hoạt động bình thường.');
      return;
    }
    setLocating(true);
    setGeoError('');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const latlng = [position.coords.latitude, position.coords.longitude];
        setUserPosition(latlng);
        setFocusPosition(latlng);
        setLocating(false);
      },
      (error) => {
        setLocating(false);
        setGeoError(error?.code === 1
          ? 'Bạn đã từ chối quyền định vị. Hãy bật quyền vị trí để xem trạm gần nhất.'
          : 'Không lấy được vị trí. Bản đồ vẫn hoạt động bình thường.');
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    );
  };

  const onFilterChange = (key) => {
    const next = key === activeFilter ? 'all' : key;
    setActiveFilter(next);
    if (next === 'nearest' && !userPosition) locateUser();
  };

  const onReserve = () => {
    if (!selectedVehicle) return;
    const required = requiredBalanceForVehicle(selectedVehicle);
    // Only block on data we actually loaded: a failed wallet/KYC fetch must
    // not false-block — the rentals page and server own the final check.
    if (documents != null && !kycVerified) {
      setAlert({
        tone: 'kyc',
        title: 'Cần xác minh giấy tờ KYC',
        text: 'Bạn cần hoàn thiện xác minh giấy tờ trước khi giữ xe. Giấy tờ đã duyệt mới đủ điều kiện thuê.',
        actionLabel: 'Đi tới Hồ sơ & giấy tờ',
        href: '/app/profile',
      });
      return;
    }
    if (required != null && walletBalance != null && Number(walletBalance) < required) {
      setAlert({
        tone: 'wallet',
        title: 'Số dư ví chưa đủ',
        text: `Xe này cần tối thiểu ${formatMoney(required)} trong ví (cọc + block thuê đầu). Số dư hiện tại: ${formatMoney(walletBalance)}.`,
        actionLabel: 'Nạp tiền vào Ví',
        href: '/app/wallet',
      });
      return;
    }
    chooseVehicle(selectedVehicle);
  };

  const onSearchSubmit = (event) => {
    event.preventDefault();
    if (visibleStations[0]) selectStation(visibleStations[0]);
  };

  const stationOpen = selectedStation?.status !== 'INACTIVE';

  return (
    <div className="customer-page station-map-page">
      <header className="station-map-head">
        <div>
          <h1>Bản đồ trạm</h1>
          <p>Tìm trạm gần nhất, kiểm tra lượng pin và đặt giữ xe trong 30 phút</p>
        </div>
        <button
          type="button"
          className="btn btn-outline station-map-locate"
          onClick={locateUser}
          disabled={locating}
          aria-busy={locating || undefined}
        >
          <Icon name="pin" size={16} />
          {locating ? 'Đang tìm vị trí…' : 'Vị trí của tôi'}
          {locating && <span className="station-map-locate-spinner" aria-hidden="true" />}
        </button>
      </header>

      {geoError && (
        <p className="station-map-geo-error" role="status">
          <Icon name="alert" size={15} /> {geoError}
        </p>
      )}

      {stationsQuery.error && (
        <div className="station-map-load-error" role="alert">
          <span>{stationsQuery.error.message || 'Không tải được danh sách trạm.'}</span>
          <button type="button" className="btn btn-outline" onClick={() => stationsQuery.reload()}>
            <Icon name="refresh" size={15} /> Thử lại
          </button>
        </div>
      )}

      <div className="station-map-frame">
        <div className="station-map-mapwrap">
          <StationMap
            stations={visibleStations}
            mode="pickup"
            selectedId={selectedId}
            onSelectStation={selectStation}
            onUserPosition={setUserPosition}
            userPosition={userPosition}
            focusPosition={focusPosition}
            height="100%"
          />

          <div className="station-map-controls">
            <form className="station-map-search" role="search" onSubmit={onSearchSubmit}>
              <Icon name="search" size={17} />
              <input
                ref={searchRef}
                type="search"
                value={query}
                placeholder="Tìm tên trạm hoặc khu vực…"
                aria-label="Tìm tên trạm hoặc khu vực"
                onChange={(event) => setQuery(event.target.value)}
              />
              {query ? (
                <button type="button" aria-label="Xóa tìm kiếm" onClick={() => setQuery('')}><Icon name="close" size={15} /></button>
              ) : (
                <kbd aria-hidden="true">⌘K</kbd>
              )}
            </form>

            <div className="station-map-pills" role="group" aria-label="Bộ lọc trạm">
              {FILTERS.map((filter) => (
                <button
                  key={filter.key}
                  type="button"
                  className={`station-map-pill${activeFilter === filter.key ? ' is-active' : ''}`}
                  aria-pressed={activeFilter === filter.key}
                  onClick={() => onFilterChange(filter.key)}
                >
                  {filter.label}
                </button>
              ))}
            </div>
          </div>

          {!selectedStation && (
            <p className="station-map-hint" role="status">
              {stationsQuery.loading
                ? 'Đang tải trạm…'
                : visibleStations.length === 0
                  ? 'Không có trạm nào khớp tìm kiếm/bộ lọc.'
                  : `${visibleStations.length} trạm — chạm vào một ghim để xem xe.`}
            </p>
          )}
        </div>

        {selectedStation && (
          <aside key={selectedId} className="station-map-sheet" aria-label={`Chi tiết ${selectedStation.name}`}>
            <div className="station-map-sheet-head">
              <div className="station-map-sheet-title">
                <h2>{selectedStation.name}</h2>
                <span className={`badge ${stationOpen ? 'badge-success' : 'badge-neutral'}`}>
                  {stationOpen ? 'Đang mở' : 'Tạm đóng'}
                </span>
              </div>
              <button
                type="button"
                className="station-map-sheet-close"
                aria-label="Đóng chi tiết trạm"
                onClick={() => setSelectedId(null)}
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <p className="station-map-sheet-address">
              <Icon name="pin" size={14} /> {selectedStation.address}
            </p>
            {selectedDistance != null && (
              <p className="station-map-sheet-distance">
                Cách bạn {formatDistance(selectedDistance)}
                {walkMinutes != null ? ` • ${walkMinutes} phút đi bộ` : ''}
              </p>
            )}

            {vehiclesQuery.loading && <p className="station-map-sheet-muted">Đang tải xe tại trạm…</p>}
            {vehiclesQuery.error && (
              <p className="station-map-sheet-muted" role="alert">
                {vehiclesQuery.error.message || 'Không tải được xe tại trạm này.'}
              </p>
            )}
            {!vehiclesQuery.loading && !vehiclesQuery.error && selectableVehicles.length === 0 && (
              <p className="station-map-sheet-muted">Trạm này hiện không có xe khả dụng.</p>
            )}

            {selectableVehicles.length > 1 && (
              <div className="station-map-vehicles" role="group" aria-label="Chọn xe tại trạm">
                {selectableVehicles.map((vehicle) => (
                  <button
                    key={vehicle.id}
                    type="button"
                    className={`station-map-vehicle-tab${String(vehicle.id) === String(selectedVehicle?.id) ? ' is-active' : ''}`}
                    aria-pressed={String(vehicle.id) === String(selectedVehicle?.id)}
                    disabled={vehicle.status !== 'AVAILABLE'}
                    onClick={() => setSelectedVehicleId(vehicle.id)}
                  >
                    #{vehicle.id} • {vehicle.battery_percent}%
                  </button>
                ))}
              </div>
            )}

            {selectedVehicle && (
              <div className="station-map-vehicle-preview">
                <div className="station-map-vehicle-media">
                  <img src={photoForVehicle(selectedVehicle)} alt={selectedVehicle.name ? `Xe ${selectedVehicle.name}` : 'Xe tại trạm'} loading="lazy" />
                  <Icon name="bike" size={28} />
                </div>
                <div className="station-map-vehicle-body">
                  <strong>
                    {selectedVehicle.name}
                    {selectedVehicle.model && selectedVehicle.model !== selectedVehicle.name
                      ? <span> • {selectedVehicle.model}</span>
                      : null}
                  </strong>
                  {batteryClamped != null && (
                    <div className="station-map-meter">
                      <span className="station-map-meter-label">
                        <Icon name="battery" size={15} /> {batteryClamped}% Pin
                      </span>
                      <div
                        className="station-map-meter-bar"
                        role="progressbar"
                        aria-label="Pin xe"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={batteryClamped}
                      >
                        {Array.from({ length: 10 }, (_, i) => (
                          <span key={i} className={i < Math.round(batteryClamped / 10) ? 'is-filled' : ''} />
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="station-map-chips">
                    <span>{selectedVehicle.status === 'AVAILABLE' ? 'Sẵn sàng giữ xe' : 'Không khả dụng'}</span>
                  </div>
                </div>
              </div>
            )}

            <div className="station-map-actions">
              <button
                type="button"
                className="rent-primary station-map-reserve"
                disabled={!selectedVehicle || selectedVehicle.status !== 'AVAILABLE'}
                onClick={onReserve}
              >
                Đặt giữ xe 30 phút
              </button>
              {directionsUrl && (
                <a
                  className="btn btn-outline station-map-directions"
                  href={directionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Icon name="route" size={16} /> Chỉ đường tới trạm
                </a>
              )}
            </div>
          </aside>
        )}
      </div>

      <Overlay
        open={Boolean(alert)}
        onClose={() => setAlert(null)}
        label={alert?.title || 'Thông báo'}
        className="station-map-alert-panel"
      >
        {alert && (
          <div className="station-map-alert">
            <span className="station-map-alert-icon" aria-hidden="true">
              <Icon name={alert.tone === 'wallet' ? 'wallet' : 'shield'} size={24} />
            </span>
            <h2>{alert.title}</h2>
            <p>{alert.text}</p>
            <div className="station-map-alert-actions">
              <Link className="btn btn-primary" to={alert.href} onClick={() => setAlert(null)}>
                {alert.actionLabel}
              </Link>
              <button type="button" className="btn btn-outline" onClick={() => setAlert(null)}>
                Để sau
              </button>
            </div>
          </div>
        )}
      </Overlay>
    </div>
  );
}
