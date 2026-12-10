import React from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { directionsUrlForStation, fetchAllVehicles, fetchStationById, vehicleNameMap } from '../catalog/stationCatalog.js';
import { ErrorState } from '../landing/ui.jsx';
import { HoldCountdown, StatusBadge } from './shared.jsx';
import { isActiveRentalStatus, isIncidentRentalStatus, selectActiveRental } from './rentalLifecycle.js';
import { cardPointerFx } from '../../lib/pointerFx.js';

function promoDiscount(promo) {
  if (!promo) return '';
  return promo.discount_type === 'PERCENTAGE'
    ? `Giảm ${Number(promo.discount_value)}%`
    : `Giảm ${formatMoney(promo.discount_value)}`;
}

export function CustomerOverview() {
  const rentalsQuery = useAsync(
    ({ signal }) => api.getRentals({ page: 1, page_size: 20 }, { signal }),
    [],
  );
  const walletQuery = useAsync(({ signal }) => api.getWallet({ signal }), []);
  const documentsQuery = useAsync(
    ({ signal }) => api.getDocuments({ page: 1, page_size: 100 }, { signal }),
    [],
  );
  const promotionsQuery = useAsync(
    ({ signal }) => api.promotions(undefined, { signal }),
    [],
  );
  const vehicleNamesQuery = useAsync(
    async ({ signal }) => vehicleNameMap(await fetchAllVehicles({ signal })),
    [],
  );

  const rentals = rentalsQuery.data ?? [];
  const meta = rentalsQuery.meta ?? {};
  const wallet = walletQuery.data ?? null;
  const walletOk = walletQuery.data != null && !walletQuery.error;
  const documents = documentsQuery.data ?? null;
  const promotions = promotionsQuery.data ?? [];
  const promosOk = promotionsQuery.data != null && !promotionsQuery.error;
  const vehicleNames = vehicleNamesQuery.data ?? {};
  const rentalsOk = rentalsQuery.data != null && !rentalsQuery.error;
  const rentalsError = rentalsQuery.error;
  const loading = [rentalsQuery, walletQuery, documentsQuery, promotionsQuery, vehicleNamesQuery]
    .some((query) => query.loading && query.data == null);

  const loadAll = () => {
    rentalsQuery.reload();
    walletQuery.reload();
    documentsQuery.reload();
    promotionsQuery.reload();
    vehicleNamesQuery.reload();
  };

  const activeRental = selectActiveRental(rentals);
  const activeIncident = isIncidentRentalStatus(activeRental?.status);

  const originQuery = useAsync(
    ({ signal }) => fetchStationById(activeRental.pickup_station_id, { signal }),
    [activeRental?.id, activeRental?.pickup_station_id],
    { enabled: Boolean(activeRental?.pickup_station_id) },
  );
  const origin = originQuery.loading ? null : originQuery.data ?? null;

  const recentTrips = rentals.filter((item) => !isActiveRentalStatus(item.status)).slice(0, 5);
  const verified = documents?.some((doc) => doc.verified_status === 'VERIFIED');
  const pendingKyc = documents?.some((doc) => doc.verified_status === 'PENDING');
  const directionsUrl = directionsUrlForStation(origin);
  const totalTrips = meta?.total != null ? Number(meta.total) : null;

  return (
    <div className="customer-page dash-page">
      <header className="customer-page-head dash-head">
        <div>
          <h1>Tổng quan</h1>
          <p>Trạng thái chuyến xe, số dư ví và giấy tờ xác minh</p>
        </div>
        {rentalsOk && !activeRental && !loading && (
          <Link className="customer-primary-link" to="/app/map"><Icon name="pin" size={16} /> Tìm trạm & xe</Link>
        )}
      </header>

      {loading && (
        <div className="dash-skeleton" role="status" aria-label="Đang tải tổng quan">
          <div className="customer-card dash-loading"><span className="skeleton-line" style={{ width: '45%' }} /><span className="skeleton-line short" /></div>
          <div className="dash-kpis" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <div className="dash-kpi" key={i}><span className="skeleton-line short" /></div>
            ))}
          </div>
        </div>
      )}

      {!loading && !rentalsOk && (
        <section className="customer-card dash-error">
          <ErrorState error={rentalsError} onRetry={() => loadAll()} />
        </section>
      )}

      {!loading && rentalsOk && activeRental && (
        <section className={`dash-hero${activeIncident ? ' is-incident' : ''}`} aria-label="Chuyến xe đang hoạt động">
          <div className="dash-hero-main">
            <StatusBadge status={activeRental.status} />
            <h2>{activeRental.vehicle_name || 'Xe của bạn'} · Mã chuyến {activeRental.id}</h2>
            <p className="dash-hero-sub">
              {origin?.name ? `${origin.name}${origin.address ? ` · ${origin.address}` : ''}` : `Trạm nhận xe #${activeRental.pickup_station_id}`}
              {activeRental.actual_start_time ? ` · Bắt đầu ${formatDateTime(activeRental.actual_start_time)}` : ''}
              {activeRental.elapsed_seconds != null && activeRental.status !== 'RESERVED' ? ` · Đã đi ${Math.round(activeRental.elapsed_seconds / 60)} phút` : ''}
            </p>
            {activeIncident && (
              <p className="dash-hero-sub">
                Chuyến này đang bị chặn thuê mới cho đến khi hồ sơ sự cố được giải quyết. Nghĩa vụ bồi thường (nếu có) được nhân viên chốt theo quy trình. Liên hệ Hỗ trợ để biết chi tiết hồ sơ của bạn.
              </p>
            )}
            <div className="dash-hero-actions">
              {activeIncident ? (
                <Link className="customer-primary-link" to="/app/support"><Icon name="messageCircle" size={16} /> Liên hệ Hỗ trợ về sự cố</Link>
              ) : (
                <Link className="customer-primary-link" to="/app/rentals">
                  {activeRental.status === 'IN_RENT' ? 'Xem chuyến đi / Trả xe' : 'Xem chuyến đi'} <Icon name="arrowRight" size={16} />
                </Link>
              )}
              {activeRental.status === 'RESERVED' && directionsUrl && (
                <a
                  className="customer-secondary-link"
                  href={directionsUrl}
                  target="_blank" rel="noopener noreferrer"
                >
                  <Icon name="route" size={16} /> Chỉ đường tới trạm nhận
                </a>
              )}
            </div>
          </div>
          {activeRental.status === 'RESERVED' && (
            <HoldCountdown expiresAt={activeRental.expires_at} onExpired={() => loadAll()} />
          )}
        </section>
      )}

      {!loading && rentalsOk && !activeRental && (
        <section className="dash-hero is-booking" aria-label="Tìm xe mới">
          <div className="dash-hero-main">
            <span className="customer-status-badge tone-success">Sẵn sàng thuê xe</span>
            <h2>Thuê một chiếc xe mới</h2>
            <p className="dash-hero-sub">Chọn xe trên bản đồ, xe được giữ 30 phút tới khi nhân viên bàn giao</p>
            <div className="dash-hero-actions">
              <Link className="customer-primary-link" to="/app/map"><Icon name="pin" size={16} /> Tìm trạm & xe</Link>
              <Link className="customer-secondary-link" to="/app/rentals"><Icon name="bike" size={16} /> Thuê xe ngay</Link>
            </div>
          </div>
          <div className="dash-hero-side" aria-hidden="true">
            <Icon name="bike" size={72} />
          </div>
        </section>
      )}

      {!loading && (
        <>
          <div className="dash-kpis ev-stagger" aria-label="Chỉ số cá nhân">
            <Link className="dash-kpi ev-spotlight" to="/app/wallet" {...cardPointerFx}>
              <span className="dash-kpi-label">Số dư ví</span>
              <strong>{walletOk && wallet ? formatMoney(wallet.balance) : '—'}</strong>
              <small>{walletOk ? (wallet?.status || 'Khả dụng') : 'Xem tại Ví'}</small>
            </Link>
            <Link className="dash-kpi ev-spotlight" to="/app/profile?tab=documents" {...cardPointerFx}>
              <span className="dash-kpi-label">Giấy tờ KYC</span>
              <strong>{documents == null ? '—' : verified ? 'Đã xác minh' : pendingKyc ? 'Chờ duyệt' : 'Chưa có'}</strong>
              <small>{verified ? 'Đủ điều kiện thuê xe' : 'Hoàn thiện để thuê xe'}</small>
            </Link>
            <Link className="dash-kpi ev-spotlight" to="/app/history" {...cardPointerFx}>
              <span className="dash-kpi-label">Chuyến đã thuê</span>
              <strong>{!rentalsOk ? '—' : (totalTrips != null && Number.isFinite(totalTrips) ? totalTrips : rentals.length)}</strong>
              <small>{rentalsOk ? 'Lịch sử & hóa đơn' : 'Chưa tải được'}</small>
            </Link>
            <div className="dash-kpi">
              <span className="dash-kpi-label">Ưu đãi</span>
              <strong>{promosOk ? promotions.length : '—'}</strong>
              <small>{!promosOk ? 'Không tải được' : (promotions.length ? promoDiscount(promotions[0]) : 'Chưa có ưu đãi')}</small>
            </div>
          </div>

          <div className="dash-grid">
            <section className="customer-card dash-panel" aria-label="Chuyến gần đây">
              <div className="dash-panel-head">
                <h2>Chuyến gần đây</h2>
                <Link className="dash-panel-link" to="/app/history">Tất cả <Icon name="arrowRight" size={14} /></Link>
              </div>
              {recentTrips.length === 0 ? (
                <div className="dash-empty">
                  <p className="customer-muted">Chưa có chuyến hoàn tất nào. Chuyến đầu tiên của bạn sẽ hiện tại đây.</p>
                  <ul className="dash-next-steps">
                    <li className={verified ? 'is-done' : ''}>
                      <Icon name={verified ? 'checkCircle' : 'idCard'} size={18} />
                      <span>
                        <strong>Giấy tờ xác minh</strong>
                        <small>{verified ? 'Đã xác minh — đủ điều kiện thuê xe' : pendingKyc ? 'Đang chờ duyệt' : 'Cần hoàn thiện trước lần thuê đầu tiên'}</small>
                      </span>
                      {!verified && <Link to="/app/profile?tab=documents">Hoàn thiện</Link>}
                    </li>
                    <li className={walletOk && wallet && Number(wallet.balance) > 0 ? 'is-done' : ''}>
                      <Icon name="wallet" size={18} />
                      <span>
                        <strong>Số dư ví</strong>
                        <small>{walletOk && wallet ? `Hiện có ${formatMoney(wallet.balance)}` : 'Chưa tải được số dư'}</small>
                      </span>
                      <Link to="/app/wallet">Xem ví</Link>
                    </li>
                  </ul>
                </div>
              ) : (
                <ul className="dash-recent">
                  {recentTrips.map((item) => (
                    <li key={item.id}>
                      <Link className="dash-recent-row" to={`/app/history?rentalId=${encodeURIComponent(String(item.id))}`}>
                        <span className="dash-recent-main">
                          <strong>{item.vehicle_name || vehicleNames[String(item.vehicle_id)] || item.vehicle_id}</strong>
                          <small>{formatDateTime(item.created_at)}</small>
                        </span>
                        <StatusBadge status={item.status} />
                        <strong className="dash-recent-amount">{formatMoney(item.total_price)}</strong>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <div className="dash-rail">
              <section className="customer-card dash-panel" aria-label="Thao tác nhanh">
                <h2>Thao tác nhanh</h2>
                <div className="dash-actions">
                  <Link to="/app/map"><Icon name="pin" size={18} /><span>Bản đồ trạm</span></Link>
                  <Link to="/app/wallet"><Icon name="wallet" size={18} /><span>Ví & nạp demo</span></Link>
                  {!verified && <Link to="/app/profile?tab=documents"><Icon name="idCard" size={18} /><span>Hoàn thiện KYC</span></Link>}
                  <Link to="/app/support"><Icon name="messageCircle" size={18} /><span>Hỗ trợ</span></Link>
                </div>
              </section>

              {promotions.length > 0 && (
                <section className="customer-card dash-panel dash-promo" aria-label="Ưu đãi nổi bật">
                  <h2><Icon name="gift" size={16} /> Ưu đãi nổi bật</h2>
                  <p className="customer-muted">{promotions[0].description || 'Ưu đãi cho chuyến xe điện của bạn.'}</p>
                  <Link className="dash-panel-link" to="/app/map">{promoDiscount(promotions[0])} — xem xe phù hợp <Icon name="arrowRight" size={14} /></Link>
                </section>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

