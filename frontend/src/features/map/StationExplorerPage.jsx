import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import AuthModal from '../landing/AuthModal.jsx';
import { useVehicleGate } from '../landing/gate.js';
import MapSearchBar from './MapSearchBar.jsx';
import StationMap from './StationMap.jsx';
import { formatDistance, haversine, toLatLng } from './mapUtils.js';

const STATUS_LABELS = {
  AVAILABLE: 'Sẵn sàng',
  RESERVED: 'Đã giữ xe',
  IN_RENT: 'Đang thuê',
  MAINTENANCE: 'Đang bảo trì',
};

export default function StationExplorerPage() {
  const [stations, setStations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [filters, setFilters] = useState({ quick: 'all', sortNearest: false });
  const [selectedId, setSelectedId] = useState(null);
  const [vehicles, setVehicles] = useState([]);
  const [vehiclesLoading, setVehiclesLoading] = useState(false);
  const [userPosition, setUserPosition] = useState(null);
  const [destination, setDestination] = useState(null);
  const [focusPosition, setFocusPosition] = useState(null);
  const [mobileView, setMobileView] = useState('map');
  const chooseVehicle = useVehicleGate();

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    api.stations({ page: 1, page_size: 100 }, { signal: controller.signal })
      .then(({ data }) => { setStations(data || []); setLoading(false); })
      .catch((err) => { if (err?.name !== 'AbortError') { setError(err); setLoading(false); } });
    return () => controller.abort();
  }, []);

  const reference = destination || userPosition;

  const visibleStations = useMemo(() => {
    let list = stations.filter((station) => {
      if (filters.quick === 'available') return Number(station.available_vehicle_count) > 0;
      if (filters.quick === 'return') return Number(station.available_spaces) > 0;
      return true;
    });
    if (filters.sortNearest && reference) {
      list = [...list].sort((a, b) => {
        const da = haversine(reference, toLatLng(a));
        const db = haversine(reference, toLatLng(b));
        return (da ?? Infinity) - (db ?? Infinity);
      });
    }
    return list;
  }, [stations, filters, reference]);

  const selectedStation = stations.find((station) => String(station.id) === String(selectedId)) || null;
  const selectedDistance = selectedStation && reference ? haversine(reference, toLatLng(selectedStation)) : null;

  useEffect(() => {
    if (!selectedId) { setVehicles([]); return undefined; }
    const controller = new AbortController();
    setVehiclesLoading(true);
    api.stationVehicles(selectedId, undefined, { signal: controller.signal })
      .then(({ data }) => { setVehicles(data || []); setVehiclesLoading(false); })
      .catch((err) => { if (err?.name !== 'AbortError') setVehiclesLoading(false); });
    return () => controller.abort();
  }, [selectedId]);

  const selectStation = (station) => {
    setSelectedId(station.id);
    const latlng = toLatLng(station);
    if (latlng) setFocusPosition(latlng);
  };

  const choosePlace = (place) => {
    setDestination([place.lat, place.lng]);
    setFocusPosition([place.lat, place.lng]);
    if (!filters.sortNearest) setFilters((current) => ({ ...current, sortNearest: true }));
  };

  const onUserPosition = (latlng) => {
    setUserPosition(latlng);
    if (!destination && !filters.sortNearest) setFilters((current) => ({ ...current, sortNearest: true }));
  };

  return (
    <div className={`ev-explorer ${mobileView === 'list' ? 'is-list-mode' : ''}`}>
      <aside className="ev-sidebar">
        <header className="ev-sidebar-head">
          <h1>Bản đồ trạm EVRide</h1>
          <p>Tìm trạm gần bạn, xem số xe và chỗ trả trực tiếp trên bản đồ.</p>
        </header>
        <MapSearchBar
          stations={stations}
          filters={filters}
          onFiltersChange={setFilters}
          onSelectStation={selectStation}
          onChoosePlace={choosePlace}
          hasReferencePoint={Boolean(reference)}
        />

        {selectedStation && (
          <section key={selectedId} className="ev-detail" aria-label="Chi tiết trạm">
            <div className="ev-detail-head">
              <div>
                <h2>{selectedStation.name}</h2>
                <p><Icon name="pin" size={15} /> {selectedStation.address}</p>
                {selectedDistance !== null && <p className="ev-distance">Cách {formatDistance(selectedDistance)}</p>}
              </div>
              <button type="button" aria-label="Đóng chi tiết trạm" onClick={() => setSelectedId(null)}><Icon name="close" size={18} /></button>
            </div>
            <div className="ev-detail-stats">
              <span><strong>{selectedStation.available_vehicle_count ?? 0}</strong> xe sẵn sàng</span>
              <span><strong>{selectedStation.available_spaces ?? 0}</strong> chỗ trả trống</span>
            </div>
            <div className="ev-detail-actions">
              <a
                className="ev-direction"
                href={`https://www.google.com/maps/dir/?api=1&destination=${toLatLng(selectedStation)?.join(',')}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon name="route" size={16} /> Chỉ đường
              </a>
            </div>
            <h3>Xe tại trạm</h3>
            {vehiclesLoading && <p className="ev-muted">Đang tải xe…</p>}
            {!vehiclesLoading && vehicles.length === 0 && <p className="ev-muted">Trạm này hiện không có xe khả dụng.</p>}
            <div className="ev-vehicle-list">
              {vehicles.map((vehicle) => {
                const available = vehicle.status === 'AVAILABLE';
                const lowBattery = Number(vehicle.battery_percent) < 40;
                return (
                  <div className="ev-vehicle" key={vehicle.id}>
                    <div className="ev-vehicle-info">
                      <strong>{vehicle.name}</strong>
                      <span className={lowBattery ? 'ev-low' : ''}>PIN {vehicle.battery_percent}% · {STATUS_LABELS[vehicle.status] || vehicle.status}</span>
                      <span>{formatMoney(vehicle.first_30_minutes_price)} / 30 phút</span>
                    </div>
                    <button type="button" disabled={!available} onClick={() => chooseVehicle(vehicle)}>
                      {available ? 'Chọn xe' : 'Không khả dụng'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <div className="ev-list-head">
          <h2>Danh sách trạm</h2>
          <span>{visibleStations.length} trạm</span>
        </div>
        <div className="ev-station-list ev-stagger">
          {loading && <p className="ev-muted">Đang tải trạm xe…</p>}
          {error && <div className="ev-error" role="alert">{error.message || 'Không tải được danh sách trạm.'}</div>}
          {!loading && !error && visibleStations.length === 0 && <p className="ev-muted">Không có trạm nào khớp bộ lọc.</p>}
          {visibleStations.map((station) => {
            const distance = reference ? haversine(reference, toLatLng(station)) : null;
            return (
              <button
                type="button"
                key={station.id}
                className={`ev-station-item ${String(station.id) === String(selectedId) ? 'is-active' : ''}`}
                onClick={() => selectStation(station)}
              >
                <span className="ev-station-icon"><Icon name="pin" size={17} /></span>
                <span className="ev-station-main">
                  <strong>{station.name}</strong>
                  <small>{station.address}</small>
                  <small>{station.available_vehicle_count ?? 0} xe · {station.available_spaces ?? 0} chỗ trả</small>
                </span>
                {distance !== null && <span className="ev-station-distance">{formatDistance(distance)}</span>}
              </button>
            );
          })}
        </div>
      </aside>

      <section className="ev-map-pane">
        <div className="ev-mobile-toggle" role="group" aria-label="Chế độ xem">
          <button type="button" className={mobileView === 'map' ? 'is-active' : ''} onClick={() => setMobileView('map')}><Icon name="grid" size={16} /> Bản đồ</button>
          <button type="button" className={mobileView === 'list' ? 'is-active' : ''} onClick={() => setMobileView('list')}><Icon name="route" size={16} /> Danh sách</button>
        </div>
        <StationMap
          stations={stations}
          mode="pickup"
          selectedId={selectedId}
          onSelectStation={selectStation}
          onUserPosition={onUserPosition}
          userPosition={userPosition}
          destination={destination}
          focusPosition={focusPosition}
          viewMode={mobileView}
        />
      </section>

      <AuthModal />
    </div>
  );
}
