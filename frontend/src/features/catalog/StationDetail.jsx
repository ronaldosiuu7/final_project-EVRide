import React from 'react';
import { Icon } from '../../lib/icons.jsx';
import { formatStationOperatingHours, StationSpacesBadge, StationVehicleBadge } from '../../lib/primitives.jsx';

// Shared station-detail pieces for the drawer / explorer surfaces: the
// header (name, address, distance, close) and the facts block (badges +
// detail rows for the drawer, stat chips for the explorer). Surface chrome
// (photo, mini-map, vehicle list) stays with the surface.
export function StationDetailHeader({ station, distanceLabel, onClose }) {
  return (
    <div className="ev-detail-head">
      <div>
        <h2>{station.name}</h2>
        <p><Icon name="pin" size={15} /> {station.address}</p>
        {distanceLabel && <p className="ev-distance">{distanceLabel}</p>}
      </div>
      {onClose && (
        <button type="button" aria-label="Đóng chi tiết trạm" onClick={onClose}><Icon name="close" size={18} /></button>
      )}
    </div>
  );
}

export function StationFacts({ station, variant = 'drawer' }) {
  if (variant === 'explorer') {
    return (
      <div className="ev-detail-stats">
        <span><strong>{station.available_vehicle_count ?? 0}</strong> xe sẵn sàng</span>
        <span><strong>{station.available_spaces ?? 0}</strong> chỗ trả trống</span>
      </div>
    );
  }
  return (
    <>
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
    </>
  );
}
