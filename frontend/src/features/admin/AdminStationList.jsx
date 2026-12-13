import React from 'react';
import { useAsync } from '../../lib/useAsync.js';
import { AsyncSection, formatStationOperatingHours, ToneBadge } from '../../lib/primitives.jsx';
import { adminData } from './adminData.js';

const STATION_STATUS = {
  ACTIVE: { label: 'Đang hoạt động', tone: 'success' },
  INACTIVE: { label: 'Tạm ngừng', tone: 'neutral' },
};

const AdminStationList = () => {
  const stationsState = useAsync(({ signal }) => adminData.listStations({ signal }), []);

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
          <div className="data-table-wrapper">
            <table className="data-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Tên trạm</th>
                  <th>Địa chỉ</th>
                  <th>Tọa độ</th>
                  <th>Giờ mở cửa</th>
                  <th>Đang đỗ / Sức chứa</th>
                  <th>Chỗ trống</th>
                  <th>Xe có thể đặt</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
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
              </tbody>
            </table>
          </div>
        )}
      </AsyncSection>
    </div>
  );
};

export default AdminStationList;
