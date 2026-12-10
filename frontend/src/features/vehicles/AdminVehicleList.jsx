import React from 'react';
import { formatMoney } from '../../lib/format.js';
import { useAsync } from '../../lib/useAsync.js';
import { adminData } from '../admin/adminData.js';

const getVehicleStatusBadge = (status) => {
  if (status === 'AVAILABLE') return <span className="badge badge-success">AVAILABLE</span>;
  if (status === 'RESERVED') return <span className="badge badge-warning">RESERVED</span>;
  if (status === 'IN_RENT') return <span className="badge badge-warning">IN_RENT</span>;
  return <span className="badge badge-danger">{status}</span>;
};

const AdminVehicleList = () => {
  const vehiclesState = useAsync(({ signal }) => adminData.listVehicles({ signal }), []);
  const stationsState = useAsync(({ signal }) => adminData.listStations({ signal }), []);
  const vehicles = vehiclesState.data ?? [];
  const stations = stationsState.data ?? [];

  const getStationDisplay = (currentStationId) => {
    if (currentStationId === null) return 'Không ở trạm';
    const found = stations.find((s) => s.id === currentStationId);
    return found ? `${found.name} (#${found.id})` : `#${currentStationId}`;
  };
  return (
    <div>
      <h2>Danh sách ô tô điện</h2>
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
              <th>Giá thuê/ngày</th>
              <th>Tiền cọc</th>
            </tr>
          </thead>
          <tbody>
            {vehicles.map((vehicle) => (
              <tr key={vehicle.id}>
                <td>#{vehicle.id}</td>
                <td>{vehicle.name}</td>
                <td>{vehicle.type}</td>
                <td>{vehicle.battery_percent}%</td>
                <td>{getVehicleStatusBadge(vehicle.status)}</td>
                <td>{getStationDisplay(vehicle.current_station_id)}</td>
                <td>{formatMoney(vehicle.daily_price)}</td>
                <td>{formatMoney(vehicle.deposit_amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default AdminVehicleList;