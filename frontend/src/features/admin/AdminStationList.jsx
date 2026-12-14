import React from 'react';
import { AsyncSection, formatStationOperatingHours, ToneBadge } from '../../lib/primitives.jsx';
import { useAllStations } from '../catalog/useCatalog.js';
import AdminTable from './AdminTable.jsx';

const STATION_STATUS = {
  ACTIVE: { label: 'Đang hoạt động', tone: 'success' },
  INACTIVE: { label: 'Tạm ngừng', tone: 'neutral' },
};

const AdminStationList = () => {
  const stationsState = useAllStations();

  return (
    <div>
      <h2>Danh sách trạm</h2>
      <AsyncSection
        query={stationsState}
        skeleton={(
          <div role="status" aria-label="Đang tải danh sách trạm">
            <span className="skeleton-line" />
            <span className="skeleton-line short" />
          </div>
        )}
        empty={<p>Chưa có trạm nào.</p>}
      >
        {(stations) => (
          <AdminTable headers={['ID', 'Tên trạm', 'Địa chỉ', 'Tọa độ', 'Giờ mở cửa', 'Đang đỗ / Sức chứa', 'Chỗ trống', 'Xe có thể đặt', 'Trạng thái']}>
            {stations.map((station) => {
              const status = STATION_STATUS[station.status] ?? { label: station.status, tone: 'neutral' };
              return (
                <tr key={station.id}>
                  <td>#{station.id}</td>
                  <td>{station.name}</td>
                  <td>{station.address}</td>
                  <td>{station.latitude}, {station.longitude}</td>
                  <td>{formatStationOperatingHours(station)}</td>
                  <td>{station.occupied_spaces} / {station.capacity}</td>
                  <td>{station.available_spaces}</td>
                  <td>{station.available_vehicle_count}</td>
                  <td><ToneBadge tone={status.tone}>{status.label}</ToneBadge></td>
                </tr>
              );
            })}
          </AdminTable>
        )}
      </AsyncSection>
    </div>
  );
};

export default AdminStationList;
