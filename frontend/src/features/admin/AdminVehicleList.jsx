import React from 'react';
import { formatMoney } from '../../lib/format.js';
import { useAsync } from '../../lib/useAsync.js';
import { AsyncSection, ToneBadge } from '../../lib/primitives.jsx';
import { stationNameMap } from '../catalog/stationCatalog.js';
import { resolveStatus } from '../../lib/statusVocabulary.js';
import { adminData } from './adminData.js';

const AdminVehicleList = () => {
  const vehiclesState = useAsync(({ signal }) => adminData.listVehicles({ signal }), []);
  const stationsState = useAsync(({ signal }) => adminData.listStations({ signal }), []);
  const stations = stationsState.data ?? [];
  const stationNames = stationNameMap(stations);

  const getStationDisplay = (currentStationId) => {
    if (currentStationId === null || currentStationId === undefined) return 'Không ở trạm';
    if (stationsState.loading && stationsState.data == null) return 'Đang tải trạm…';
    const name = stationNames[String(currentStationId)];
    return name ? `${name} (#${currentStationId})` : `#${currentStationId}`;
  };

  return (
    <div>
      <h2>Danh sách ô tô điện</h2>
      <AsyncSection
        query={vehiclesState}
        skeleton={(
          <div role="status" aria-label="Đang tải danh sách xe">
            <span className="skeleton-line" />
            <span className="skeleton-line short" />
          </div>
        )}
        empty={<p>Chưa có xe nào.</p>}
      >
        {(vehicles) => (
          <div className="data-table-wrapper">
            <table className="data-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Tên xe</th>
                  <th>Phân khúc</th>
                  <th>Pin</th>
                  <th>Trạng thái</th>
                  <th>Trạm hiện tại</th>
                  <th>Giá thuê 30 phút đầu</th>
                  <th>Tiền cọc</th>
                </tr>
              </thead>
              <tbody>
                {vehicles.map((vehicle) => {
                  const { label, tone } = resolveStatus('vehicle', vehicle.status);
                  return (
                    <tr key={vehicle.id}>
                      <td>#{vehicle.id}</td>
                      <td>{vehicle.name}</td>
                      <td>{vehicle.type}</td>
                      <td>{vehicle.battery_percent}%</td>
                      <td><ToneBadge tone={tone}>{label}</ToneBadge></td>
                      <td>{getStationDisplay(vehicle.current_station_id)}</td>
                      <td>{formatMoney(vehicle.first_30_minutes_price)}</td>
                      <td>{formatMoney(vehicle.deposit_amount)}</td>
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

export default AdminVehicleList;
