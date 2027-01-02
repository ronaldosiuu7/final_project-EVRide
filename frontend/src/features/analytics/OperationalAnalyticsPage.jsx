import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  DataTable,
  DateRangeFilter,
  EmptyState,
  ErrorState,
  StatGridSkeleton,
  StatusBadge,
  TableSkeleton,
} from '../../components/ui';
import useApiQuery from '../../hooks/useApiQuery';
import { getOperationsReport } from '../../services/analyticsApi';
import { formatDateTimeVN } from '../../utils/format';
import PeakHoursChart from './PeakHoursChart';

function getCurrentMonthRangeVN() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const today = `${map.year}-${map.month}-${map.day}`;
  const firstDay = `${map.year}-${map.month}-01`;
  return { from_date: firstDay, to_date: today };
}

export default function OperationalAnalyticsPage() {
  const [range, setRange] = useState(getCurrentMonthRangeVN);

  const opsQuery = useApiQuery(
    ({ signal }) => getOperationsReport(range, { signal }),
    [range.from_date, range.to_date]
  );

  const report = opsQuery.data;
  const summary = report?.summary;
  const current = report?.current;
  const stations = report?.stations || [];
  const peakHours = report?.peak_hours || [];
  const topRoutes = report?.top_routes || [];

  const stationColumns = [
    {
      key: 'station_name',
      header: 'Trạm xe',
      render: (s) => (
        <Link to={`/admin/stations`}>{s.station_name}</Link>
      ),
    },
    {
      key: 'status',
      header: 'Trạng thái',
      render: (s) => <StatusBadge domain="stationStatus" value={s.status} />,
    },
    { key: 'capacity', header: 'Sức chứa', align: 'right' },
    {
      key: 'vehicles_present',
      header: 'Xe tại trạm',
      align: 'right',
      render: (s) => (
        <span>
          <strong>{s.vehicles_present}</strong> <span className="muted">(Sẵn sàng: {s.available_vehicles})</span>
        </span>
      ),
    },
    {
      key: 'occupancy_percent',
      header: 'Tỷ lệ lấp đầy',
      align: 'right',
      render: (s) => {
        const pct = Math.max(0, Math.min(100, Number(s.occupancy_percent) || 0));
        const tone = pct >= 90 ? 'danger' : pct >= 70 ? 'warning' : 'success';
        return (
          <div className="occupancy-cell">
            <span className="occupancy-track" aria-hidden="true">
              <span
                className={`occupancy-fill tone-${tone}`}
                style={{ width: `${pct}%` }}
              />
            </span>
            <span className="occupancy-value">{s.occupancy_percent}%</span>
          </div>
        );
      },
    },
    { key: 'pickups', header: 'Lượt nhận xe', align: 'right' },
    { key: 'returns', header: 'Lượt trả xe', align: 'right' },
  ];

  const routeColumns = [
    {
      key: '_rank',
      header: 'Hạng',
      render: (r) => `#${r._rank}`,
    },
    { key: 'pickup_station_name', header: 'Trạm nhận xe' },
    { key: 'return_station_name', header: 'Trạm trả xe' },
    {
      key: 'rental_count',
      header: 'Số chuyến hoàn tất',
      align: 'right',
      render: (r) => <strong>{r.rental_count}</strong>,
    },
  ];

  const totalHoursRentals = peakHours.reduce((acc, row) => acc + Number(row.rental_count || 0), 0);

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h2>Phân tích vận hành</h2>
          <p className="muted">
            Thống kê trực tiếp từ cơ sở dữ liệu về lượt thuê, công suất trạm, khung giờ cao điểm, tuyến phổ biến và tình trạng đội xe.
          </p>
        </div>
        <div className="page-header-actions">
          <Link to="/admin" className="btn">
            Về tổng quan vận hành
          </Link>
          <Link to="/admin/reports" className="btn btn-primary">
            Xem báo cáo doanh thu
          </Link>
        </div>
      </div>

      <DateRangeFilter label="Khoảng ngày phân tích" value={range} onChange={setRange} />

      {opsQuery.loading ? (
        <div className="stack-lg">
          <StatGridSkeleton count={6} message="Đang tổng hợp dữ liệu vận hành..." />
          <TableSkeleton columns={5} rows={4} message="Đang tải bảng hiệu suất trạm..." />
        </div>
      ) : opsQuery.error ? (
        <ErrorState error={opsQuery.error} onRetry={opsQuery.reload} />
      ) : !report ? (
        <EmptyState
          title="Chưa có dữ liệu báo cáo vận hành"
          hint="Thử chọn khoảng ngày khác hoặc xóa bộ lọc ngày để xem toàn bộ dữ liệu."
        />
      ) : (
        <div className="stack-lg">
          <div>
            <div className="page-header">
              <h3 className="section-title">1. Chỉ số vận hành trong kỳ &amp; hiện tại</h3>
              {report.generated_at && (
                <span className="muted">Cập nhật lúc {formatDateTimeVN(report.generated_at)}</span>
              )}
            </div>
            <div className="stats-grid">
              <div className="stat-card">
                <h4>Lượt thuê trong kỳ</h4>
                <p>{summary?.trip_count ?? 0}</p>
                <small>Hoàn tất: {summary?.completed_trip_count ?? 0} chuyến</small>
              </div>
              <div className="stat-card">
                <h4>Thời lượng chuyến trung bình</h4>
                <p>
                  {summary?.average_trip_minutes !== null && summary?.average_trip_minutes !== undefined
                    ? `${summary.average_trip_minutes} phút`
                    : '—'}
                </p>
                <small>Tính trên chuyến hoàn tất trong kỳ</small>
              </div>
              <div className="stat-card">
                <h4>Khách hàng tham gia</h4>
                <p>{summary?.customer_count ?? 0}</p>
                <small>
                  Hủy: {summary?.cancelled_count ?? 0} · Hết hạn giữ: {summary?.expired_count ?? 0}
                </small>
              </div>
              <div className="stat-card">
                <h4>Chuyến đang diễn ra (hiện tại)</h4>
                <p>
                  {(current?.active_rentals?.in_rent ?? 0) +
                    (current?.active_rentals?.return_pending ?? 0) +
                    (current?.active_rentals?.reserved ?? 0)}
                </p>
                <small>
                  Đang thuê: {current?.active_rentals?.in_rent ?? 0} · Chờ quyết toán:{' '}
                  {current?.active_rentals?.return_pending ?? 0} · Giữ chỗ:{' '}
                  {current?.active_rentals?.reserved ?? 0}
                </small>
              </div>
              <div className="stat-card">
                <h4>Kiểm tra 24h &amp; cảnh báo mở</h4>
                <p>{current?.check_ins_due ?? 0}</p>
                <small>
                  Sự cố mở: {current?.open_incidents ?? 0} · Bảo trì mở: {current?.open_maintenance ?? 0}
                </small>
              </div>
              <div className="stat-card">
                <h4>Pin đội xe (hiện tại)</h4>
                <p>
                  {current?.average_battery_percent !== null && current?.average_battery_percent !== undefined
                    ? `${current.average_battery_percent}%`
                    : '—'}
                </p>
                <small>
                  Tổng xe: {current?.vehicle_count ?? 0} · Pin dưới 20% (sẵn sàng): {current?.low_battery_count ?? 0}
                </small>
              </div>
            </div>
          </div>

          <div className="grid-2">
            <div className="card stack-md">
              <h3>2. Phân bổ trạng thái đội xe (hiện tại)</h3>
              <div className="status-summary-grid">
                {(current?.vehicles_by_status || []).map((item) => (
                  <div key={item.status} className="status-summary-item">
                    <StatusBadge domain="vehicleStatus" value={item.status} />
                    <strong className="status-summary-count">{item.count}</strong>
                  </div>
                ))}
              </div>
            </div>

            <div className="card stack-md">
              <h3>3. Bảo trì, sự cố &amp; hỗ trợ trong kỳ</h3>
              <dl className="detail-grid">
                <div className="detail-item">
                  <dt>Phiếu bảo trì</dt>
                  <dd>
                    Mở mới: <strong>{report.maintenance?.opened ?? 0}</strong> · Hoàn tất:{' '}
                    <strong>{report.maintenance?.completed ?? 0}</strong> · Đã hủy:{' '}
                    <strong>{report.maintenance?.cancelled ?? 0}</strong>
                  </dd>
                </div>
                <div className="detail-item">
                  <dt>Hồ sơ sự cố</dt>
                  <dd>
                    Tiếp nhận: <strong>{report.incidents?.reported ?? 0}</strong> · Xác nhận:{' '}
                    <strong>{report.incidents?.confirmed ?? 0}</strong> · Bác bỏ:{' '}
                    <strong>{report.incidents?.dismissed ?? 0}</strong>
                  </dd>
                </div>
                <div className="detail-item">
                  <dt>Yêu cầu hỗ trợ</dt>
                  <dd>
                    Tạo mới: <strong>{report.tickets?.created ?? 0}</strong> · Đã xử lý:{' '}
                    <strong>{report.tickets?.resolved ?? 0}</strong> · Đang mở:{' '}
                    <strong>{current?.open_tickets ?? 0}</strong>
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="stack-md">
            <h3 className="section-title">4. Hiệu suất theo trạm</h3>
            <DataTable
              columns={stationColumns}
              rows={stations}
              rowKey="station_id"
              emptyTitle="Chưa có dữ liệu trạm"
              emptyHint="Các trạm sẽ hiển thị tại đây khi có dữ liệu trong hệ thống."
            />
          </div>

          <div className="stack-md">
            <h3 className="section-title">5. Khung giờ cao điểm</h3>
            {totalHoursRentals === 0 ? (
              <EmptyState
                title="Chưa có lượt bắt đầu thuê trong khoảng ngày này"
                hint="Thử chọn 'Xóa lọc' để xem phân bổ khung giờ trên toàn bộ lịch sử."
              />
            ) : (
              <PeakHoursChart items={peakHours} />
            )}
          </div>

          <div className="stack-md">
            <h3 className="section-title">6. Tuyến di chuyển phổ biến (Top 10)</h3>
            <DataTable
              columns={routeColumns}
              rows={topRoutes.map((item, idx) => ({ ...item, _rank: idx + 1 }))}
              rowKey={(r) => `${r.pickup_station_id}-${r.return_station_id}`}
              emptyTitle="Chưa có chuyến hoàn tất trong khoảng ngày này"
              emptyHint="Các tuyến nhận – trả phổ biến sẽ hiển thị khi có chuyến hoàn tất."
            />
          </div>
        </div>
      )}
    </div>
  );
}
