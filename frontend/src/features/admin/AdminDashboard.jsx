import React, { useMemo } from 'react';
import { formatMoney } from '../../lib/format.js';
import { formatDateTime } from '../../lib/format.js';
import { useAsync } from '../../lib/useAsync.js';
import { ToneBadge } from '../../lib/primitives.jsx';
import { labelForVehicleStatus, resolveStatus } from '../../lib/statusVocabulary.js';
import { adminData, deriveAdminOverview } from './adminData.js';

// Per-section async state: one failing source shows its own error + retry
// in its section instead of blanking the whole dashboard (the former
// all-or-nothing gate on all three datasets).
function SectionState({ query, label, children }) {
  if (query.loading && query.data == null) {
    return (
      <div role="status" aria-label={label}>
        <span className="skeleton-line" />
        <span className="skeleton-line short" />
      </div>
    );
  }
  if (query.error && query.data == null) {
    return (
      <div className="admin-section-error" role="alert">
        <p>Không tải được dữ liệu.</p>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => query.reload()}>Thử lại</button>
      </div>
    );
  }
  return children;
}

const AdminDashboard = () => {
  const stationsState = useAsync(({ signal }) => adminData.listStations({ signal }), []);
  const vehiclesState = useAsync(({ signal }) => adminData.listVehicles({ signal }), []);
  const revenueState = useAsync(({ signal }) => adminData.revenue({ signal }), []);
  const ticketsState = useAsync(({ signal }) => adminData.recentTickets({ signal }), []);

  const stations = stationsState.data ?? [];
  const vehicles = vehiclesState.data ?? [];
  const overview = useMemo(
    () => deriveAdminOverview(stations, vehicles),
    [stations, vehicles],
  );
  const activeStationCount = stations.filter((s) => s.status === 'ACTIVE').length;

  return (
    <div>
      <h2>Tổng quan hệ thống</h2>

      <div className="stats-grid">
        <div className="stat-card">
          <h4>Tổng số xe</h4>
          <SectionState query={vehiclesState} label="Đang tải số xe"><p>{vehicles.length}</p></SectionState>
        </div>
        <div className="stat-card">
          <h4>Tổng số trạm (Đang hoạt động)</h4>
          <SectionState query={stationsState} label="Đang tải số trạm">
            <p>{stations.length} ({activeStationCount})</p>
          </SectionState>
        </div>
        <div className="stat-card">
          <h4>Doanh thu</h4>
          <SectionState query={revenueState} label="Đang tải doanh thu">
            <p>{formatMoney(revenueState.data)}</p>
          </SectionState>
        </div>
        <div className="stat-card">
          <h4>Trạm sắp đầy chỗ đỗ</h4>
          <SectionState query={stationsState} label="Đang tải trạm sắp đầy">
            <p>{overview.nearFullStations.length}</p>
          </SectionState>
        </div>
      </div>

      <h3 className="admin-section-title">Thống kê xe theo trạng thái</h3>
      <SectionState query={vehiclesState} label="Đang tải thống kê xe">
        <div className="stats-grid">
          {overview.vehiclesByStatus.map((item) => (
            <div className="stat-card" key={item.status}>
              <h4>{labelForVehicleStatus(item.status)}</h4>
              <p>{item.count} xe</p>
            </div>
          ))}
        </div>
      </SectionState>

      <h3 className="admin-section-title">Trạm sắp đầy chỗ đỗ</h3>
      <SectionState query={stationsState} label="Đang tải trạm sắp đầy">
        <div className="data-table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>ID Trạm</th>
                <th>Tên trạm</th>
                <th>Sức chứa</th>
                <th>Chỗ trống</th>
              </tr>
            </thead>
            <tbody>
              {overview.nearFullStations.map((station) => (
                <tr key={station.id}>
                  <td>#{station.id}</td>
                  <td>{station.name}</td>
                  <td>{station.capacity}</td>
                  <td>
                    <span className="badge badge-warning">{station.available_spaces} chỗ</span>
                  </td>
                </tr>
              ))}
              {overview.nearFullStations.length === 0 && (
                <tr><td colSpan="4">Không có trạm nào sắp đầy.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </SectionState>

      <h3 className="admin-section-title">Sự cố gần đây</h3>
      <SectionState query={ticketsState} label="Đang tải sự cố gần đây">
        <div className="data-table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Mã phiếu</th>
                <th>Mã chuyến thuê</th>
                <th>Tiêu đề</th>
                <th>Trạng thái</th>
                <th>Thời gian tạo</th>
              </tr>
            </thead>
            <tbody>
              {(ticketsState.data ?? []).map((ticket) => {
                const { label, tone } = resolveStatus('ticket', ticket.status);
                return (
                  <tr key={ticket.id}>
                    <td>#{ticket.id}</td>
                    <td>#{ticket.rental_id}</td>
                    <td>{ticket.title}</td>
                    <td><ToneBadge tone={tone}>{label}</ToneBadge></td>
                    <td>{formatDateTime(ticket.created_at)}</td>
                  </tr>
                );
              })}
              {(ticketsState.data ?? []).length === 0 && (
                <tr><td colSpan="5">Chưa có sự cố nào.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </SectionState>
    </div>
  );
};

export default AdminDashboard;
