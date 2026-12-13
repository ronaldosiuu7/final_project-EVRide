import React, { lazy, Suspense, useMemo } from 'react';
import { useAsync } from '../../lib/useAsync.js';
import { fetchStationById, photoForStation, STATION_FALLBACK_PHOTO } from '../catalog/stationCatalog.js';
import { VehicleRow } from '../catalog/VehicleRow.jsx';
import { StationFacts } from '../catalog/StationDetail.jsx';
import { useVehiclesForStation } from '../catalog/useCatalog.js';
import { Overlay } from '../../lib/overlay.jsx';
import { Icon } from '../../lib/icons.jsx';
// Leaflet (StationMap) lazy-loads with the drawer instead of riding the
// landing entry chunk for visitors who never open a station.
const StationMap = lazy(() => import('../map/StationMap.jsx'));
import { toLatLng } from '../map/mapUtils.js';
import { EmptyState, ErrorState, Photo, Skeleton } from '../../lib/primitives.jsx';
import { useVehicleGate } from '../catalog/vehicleGate.js';

export default function StationDrawer({ stationId, onClose }) {
  const detail = useAsync(
    ({ signal }) => fetchStationById(stationId, { signal }),
    [stationId],
    { enabled: Boolean(stationId) },
  );
  const vehicles = useVehiclesForStation(stationId);
  const reloadAll = () => { detail.reload(); vehicles.reload(); };
  const chooseVehicle = useVehicleGate({ onBeforeOpenAuth: onClose });

  const station = detail.data;
  const stationPosition = useMemo(
    () => (station ? toLatLng(station) : null),
    [station?.latitude, station?.longitude],
  );
  // Stable array identity: a fresh [station] per render rebuilt every marker.
  const drawerStations = useMemo(() => (station ? [station] : []), [station]);

  return (
    <Overlay open={Boolean(stationId)} onClose={onClose} label="Chi tiết trạm xe" className="sheet">
      <div className="drawer-head">
        <div>
          <h2 className="modal-title">{station?.name || 'Chi tiết trạm xe'}</h2>
          <p className="modal-sub">Thông tin trạm và xe đang sẵn sàng</p>
        </div>
        <button className="btn btn-icon btn-ghost" type="button" onClick={onClose} aria-label="Đóng chi tiết trạm"><Icon name="close" size={20} /></button>
      </div>

      <div className="drawer-body">
        {detail.loading && <Skeleton count={1} />}
        {detail.error && <ErrorState error={detail.error} onRetry={reloadAll} />}

        {station && !detail.loading && !detail.error && (
          <>
            <Photo src={photoForStation(station)} fallbackSrc={STATION_FALLBACK_PHOTO} alt="" className="flat" />
            <StationFacts station={station} variant="drawer" />
            {stationPosition ? (
              <Suspense fallback={<div className="drawer-map ev-map-fallback" role="status">Đang tải bản đồ…</div>}>
                <StationMap
                  stations={drawerStations}
                  mode="pickup"
                  selectedId={station.id}
                  focusPosition={stationPosition}
                  height="220px"
                  className="drawer-map"
                />
              </Suspense>
            ) : (
              <p className="ev-map-fallback">Trạm này chưa có tọa độ để hiển thị bản đồ.</p>
            )}
          </>
        )}

        <h3 className="drawer-section-title">Xe tại trạm</h3>
        {vehicles.loading && <Skeleton count={1} />}
        {vehicles.error && <ErrorState error={vehicles.error} onRetry={reloadAll} />}
        {!vehicles.loading && !vehicles.error && (vehicles.data ?? []).length === 0 && (
          <EmptyState title="Chưa có xe khả dụng" text="Trạm này hiện không có xe để thuê. Vui lòng chọn trạm khác." />
        )}
        <div className="drawer-vehicles">
          {(vehicles.loading ? [] : vehicles.data ?? []).map((vehicle) => (
            <VehicleRow key={vehicle.id} vehicle={vehicle} variant="drawer" onChoose={chooseVehicle} />
          ))}
        </div>
      </div>
    </Overlay>
  );
}
