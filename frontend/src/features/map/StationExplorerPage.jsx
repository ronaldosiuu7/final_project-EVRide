import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  applyStationFilter,
  directionsUrlForStation,
  normalizeStationFilter,
} from '../catalog/stationCatalog.js';
import { useAllStations, useVehiclesForStation } from '../catalog/useCatalog.js';
import { useStationSelection } from '../catalog/useStationSelection.js';
import { VehicleRow } from '../catalog/VehicleRow.jsx';
import { StationDetailHeader, StationFacts } from '../catalog/StationDetail.jsx';
import { Icon } from '../../lib/icons.jsx';
import { useVehicleGate } from '../catalog/vehicleGate.js';
import MapSearchBar from './MapSearchBar.jsx';
import StationMap from './StationMap.jsx';
import { formatDistance, haversine, toLatLng } from './mapUtils.js';

export default function StationExplorerPage() {
  const [filters, setFilters] = useState(() => normalizeStationFilter());
  const stationsQuery = useAllStations();
  const stations = useMemo(() => stationsQuery.data ?? [], [stationsQuery.data]);
  const {
    selectedId, setSelectedId, focusPosition, setFocusPosition, selectedStation, selectStation,
  } = useStationSelection(stations);
  const loading = stationsQuery.loading;
  const error = stationsQuery.error;
  const vehiclesQuery = useVehiclesForStation(selectedId);
  const vehicles = vehiclesQuery.loading ? [] : vehiclesQuery.data ?? [];
  const vehiclesLoading = vehiclesQuery.loading;
  const [userPosition, setUserPosition] = useState(null);
  const [destination, setDestination] = useState(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const detailRef = useRef(null);
  const chooseVehicle = useVehicleGate();

  useEffect(() => {
    if (selectedId) detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [selectedId]);

  const handleSelectStation = (station) => {
    selectStation(station);
    setSheetOpen(true);
  };

  const reference = destination || userPosition;

  const visibleStations = useMemo(
    () => applyStationFilter(stations, filters, reference),
    [stations, filters, reference],
  );

  const directionsUrl = directionsUrlForStation(selectedStation);
  const selectedDistance = selectedStation && reference ? haversine(reference, toLatLng(selectedStation)) : null;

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
    <div className={`ev-explorer ${sheetOpen ? 'is-sheet-open' : ''}`}>
      <aside className="ev-sidebar">
        <div className="ev-sheet">
          <button
            type="button"
            className="ev-sheet-handle"
            aria-expanded={sheetOpen}
            aria-controls="ev-sheet-panel"
            onClick={() => setSheetOpen((open) => !open)}
          >
            <span className="ev-sheet-grip" aria-hidden="true" />
            <span className="ev-sheet-handle-main">
              <span className="ev-sheet-handle-label">Danh sách trạm</span>
              <span className="ev-sheet-peek">
                {selectedStation ? selectedStation.name : `${visibleStations.length} trạm`}
              </span>
            </span>
            <Icon name="chevronDown" size={18} className="ev-sheet-chevron" />
          </button>
          <div className="ev-sheet-body" id="ev-sheet-panel">
            <header className="ev-sidebar-head">
              <Link to="/" className="ev-home-link"><Icon name="home" size={16} /> Trang chủ</Link>
              <h1>Bản đồ trạm EVRide</h1>
              <p>Tìm trạm gần bạn, xem số xe và chỗ trả trực tiếp trên bản đồ.</p>
            </header>

            {selectedStation && (
              <section ref={detailRef} key={selectedId} className="ev-detail" aria-label="Chi tiết trạm">
                <StationDetailHeader
                  station={selectedStation}
                  distanceLabel={selectedDistance !== null ? `Cách ${formatDistance(selectedDistance)}` : null}
                  onClose={() => setSelectedId(null)}
                />
                <StationFacts station={selectedStation} variant="explorer" />
                <div className="ev-detail-actions">
                  {directionsUrl && (
                    <a
                      className="ev-direction"
                      href={directionsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Icon name="route" size={16} /> Chỉ đường
                    </a>
                  )}
                </div>
                <h3>Xe tại trạm</h3>
                {vehiclesLoading && <p className="ev-muted">Đang tải xe…</p>}
                {!vehiclesLoading && vehicles.length === 0 && <p className="ev-muted">Trạm này hiện không có xe khả dụng.</p>}
                <div className="ev-vehicle-list">
                  {vehicles.map((vehicle) => (
                    <VehicleRow key={vehicle.id} vehicle={vehicle} variant="explorer" onChoose={chooseVehicle} />
                  ))}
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
                    onClick={() => handleSelectStation(station)}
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
          </div>
        </div>

        <div className="ev-search-slot">
          <MapSearchBar
            stations={stations}
            filters={filters}
            onFiltersChange={setFilters}
            onSelectStation={handleSelectStation}
            onChoosePlace={choosePlace}
            hasReferencePoint={Boolean(reference)}
          />
        </div>
      </aside>

      <section className="ev-map-pane">
        <StationMap
          stations={visibleStations}
          mode="pickup"
          selectedId={selectedId}
          onSelectStation={handleSelectStation}
          onUserPosition={onUserPosition}
          userPosition={userPosition}
          destination={destination}
          focusPosition={focusPosition}
          resizeSignal={sheetOpen ? 'sheet-open' : 'sheet-closed'}
        />
      </section>
    </div>
  );
}
