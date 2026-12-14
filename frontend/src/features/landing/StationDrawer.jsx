import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api.js';
import { Overlay } from '../../lib/overlay.jsx';
import { Icon } from '../../lib/icons.jsx';
import { photoForStation } from './photos.js';
import StationMap from '../map/StationMap.jsx';
import { toLatLng } from '../map/mapUtils.js';
import { EmptyState, ErrorState, Photo, Skeleton, StatusBadge } from './ui.jsx';
import { useVehicleGate } from './gate.js';

export default function StationDrawer({ stationId, onClose }) {
  const [detail, setDetail] = useState({ loading: true, data: null, error: null });
  const [vehicles, setVehicles] = useState({ loading: true, data: [], error: null });
  const [reloadKey, setReloadKey] = useState(0);
  const chooseVehicle = useVehicleGate({ onBeforeOpenAuth: onClose });

  useEffect(() => {
    if (!stationId) return undefined;
    const controller = new AbortController();
    setDetail({ loading: true, data: null, error: null });
    setVehicles({ loading: true, data: [], error: null });
    api.station(stationId, { signal: controller.signal }).then(({ data }) => setDetail({ loading: false, data, error: null }))
      .catch((error) => { if (error?.name !== 'AbortError') setDetail({ loading: false, data: null, error }); });
    api.stationVehicles(stationId, undefined, { signal: controller.signal }).then(({ data }) => setVehicles({ loading: false, data: data || [], error: null }))
      .catch((error) => { if (error?.name !== 'AbortError') setVehicles({ loading: false, data: [], error }); });
    return () => controller.abort();
  }, [stationId, reloadKey]);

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
        {detail.error && <ErrorState error={detail.error} onRetry={() => setReloadKey((value) => value + 1)} />}

        {station && !detail.error && (
          <>
            <Photo src={photoForStation(station)} alt="" className="flat" />
            <div className="card-badges" style={{ position: 'static', marginBottom: 12 }}>
              <StatusBadge tone={station.available_vehicle_count > 0 ? 'success' : 'warning'}>
                {station.available_vehicle_count > 0 ? `Còn ${station.available_vehicle_count} xe` : 'Tạm hết xe'}
              </StatusBadge>
              <StatusBadge tone={station.available_spaces > 0 ? 'success' : 'warning'}>
                {station.available_spaces > 0 ? `Có ${station.available_spaces} chỗ trả` : 'Đầy chỗ trả'}
              </StatusBadge>
            </div>
            <div className="detail-grid">
              <div className="detail-row"><small>Địa chỉ</small><span>{station.address || '—'}</span></div>
              <div className="detail-row"><small>Giờ hoạt động</small><span>{station.opens_at && station.closes_at ? `${station.opens_at.slice(0, 5)} – ${station.closes_at.slice(0, 5)}` : '24/7'}</span></div>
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
        {vehicles.error && <ErrorState error={vehicles.error} onRetry={() => setReloadKey((value) => value + 1)} />}
        {!vehicles.loading && !vehicles.error && vehicles.data.length === 0 && (
          <EmptyState title="Chưa có xe khả dụng" text="Trạm này hiện không có xe để thuê. Vui lòng chọn trạm khác." />
        )}
        <div className="drawer-vehicles">
          {vehicles.data.map((vehicle) => (
            <div className="drawer-vehicle" key={vehicle.id}>
              <div className="drawer-vehicle-info">
                <strong>{vehicle.name}</strong>
                <span>{vehicle.model} · PIN {vehicle.battery_percent}%</span>
              </div>
              <button className="btn btn-teal btn-sm" type="button" onClick={() => chooseVehicle(vehicle)}>Chọn xe</button>
            </div>
          ))}
        </div>
      </div>
    </Overlay>
  );
}
