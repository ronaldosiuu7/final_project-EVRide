import React, { useMemo } from 'react';
import { useAsync } from '../../lib/useAsync.js';
import { fetchStationById, fetchVehiclesForStation, photoForStation, STATION_FALLBACK_PHOTO } from '../catalog/stationCatalog.js';
import { Overlay } from '../../lib/overlay.jsx';
import { Icon } from '../../lib/icons.jsx';
import StationMap from '../map/StationMap.jsx';
import { toLatLng } from '../map/mapUtils.js';
import { EmptyState, ErrorState, formatStationOperatingHours, Photo, Skeleton, StationSpacesBadge, StationVehicleBadge } from '../../lib/primitives.jsx';
import { useVehicleGate } from '../../lib/vehicleGate.js';

export default function StationDrawer({ stationId, onClose }) {
  const detail = useAsync(
    ({ signal }) => fetchStationById(stationId, { signal }),
    [stationId],
    { enabled: Boolean(stationId) },
  );
  const vehicles = useAsync(
    ({ signal }) => fetchVehiclesForStation(stationId, { signal }),
    [stationId],
    { enabled: Boolean(stationId) },
  );
  const reloadAll = () => { detail.reload(); vehicles.reload(); };
  const chooseVehicle = useVehicleGate({ onBeforeOpenAuth: onClose });

  const station = detail.data;
  const stationPosition = useMemo(
    () => (station ? toLatLng(station) : null),
    [station?.latitude, station?.longitude],
  );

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
            <div className="card-badges" style={{ position: 'static', marginBottom: 12 }}>
              <StationVehicleBadge station={station} />
              <StationSpacesBadge station={station} variant="detail" />
            </div>
            <div className="detail-grid">
              <div className="detail-row"><small>Địa chỉ</small><span>{station.address || '—'}</span></div>
              <div className="detail-row"><small>Giờ hoạt động</small><span>{formatStationOperatingHours(station, ' – ')}</span></div>
              <div className="detail-row"><small>Sức chứa</small><span>{station.capacity ?? '—'} chỗ</span></div>
              <div className="detail-row"><small>Xe có thể thuê</small><span>{station.rentable_vehicles ?? '—'} xe</span></div>
            </div>
            {stationPosition ? (
              <StationMap
                stations={[station]}
                mode="pickup"
                selectedId={station.id}
                focusPosition={stationPosition}
                height="220px"
                className="drawer-map"
              />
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
            <div className="drawer-vehicle" key={vehicle.id}>
              <div className="drawer-vehicle-info">
                <strong>{vehicle.name}</strong>
                <span>{vehicle.model} · PIN {vehicle.battery_percent}%</span>
              </div>
              <button className="btn btn-teal btn-sm" type="button" disabled={vehicle.status !== 'AVAILABLE'} onClick={() => chooseVehicle(vehicle)}>{vehicle.status === 'AVAILABLE' ? 'Giữ xe này' : 'Tạm không khả dụng'}</button>
            </div>
          ))}
        </div>
      </div>
    </Overlay>
  );
}
