import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { invalidateDocuments, invalidateRentals, invalidateWallet, useDocuments, useRentals, useWallet } from '../../lib/customerResources.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { directionsUrlForStation, fetchAllVehicles, fetchStationById, resolveStationNames, vehicleNameMap } from '../catalog/stationCatalog.js';
import { ErrorState } from '../../lib/primitives.jsx';
import { HoldCountdown, KpiRow, StatusBadge } from './shared.jsx';
import { estimateFareVnd } from '../../lib/billing.js';
import { formatElapsedPillClock, isActiveRentalStatus, isIncidentRentalStatus, selectActiveRental } from './rentalLifecycle.js';

function promoDiscount(promo) {
  if (!promo) return '';
  return promo.discount_type === 'PERCENTAGE'
    ? `Giảm ${Number(promo.discount_value)}%`
    : `Giảm ${formatMoney(promo.discount_value)}`;
}

export function CustomerOverview() {
  const rentalsQuery = useRentals();
  const walletQuery = useWallet();
  const documentsQuery = useDocuments();
  const promotionsQuery = useAsync(
    ({ signal }) => api.promotions(undefined, { signal }),
    [],
  );
  const vehicleNamesQuery = useAsync(
    async ({ signal }) => fetchAllVehicles({ signal }),
    [],
  );

  const rentals = rentalsQuery.data ?? [];
  const meta = rentalsQuery.meta ?? {};
  const wallet = walletQuery.data ?? null;
  const walletOk = walletQuery.data != null && !walletQuery.error;
  const documents = documentsQuery.data ?? null;
  const promotions = promotionsQuery.data ?? [];
  const promosOk = promotionsQuery.data != null && !promotionsQuery.error;
  const allVehicles = vehicleNamesQuery.data ?? [];
  const vehicleNames = vehicleNameMap(allVehicles);
  const rentalsOk = rentalsQuery.data != null && !rentalsQuery.error;
  const rentalsError = rentalsQuery.error;
  const loading = [rentalsQuery, walletQuery, documentsQuery, promotionsQuery, vehicleNamesQuery]
    .some((query) => query.loading && query.data == null);

  const loadAll = () => {
    invalidateRentals();
    invalidateWallet();
    invalidateDocuments();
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

  const recentTrips = rentals.filter((item) => !isActiveRentalStatus(item.status)).slice(0, 3);
  const recentStationIds = recentTrips.map((item) => item.pickup_station_id).filter(Boolean).join(',');
  const recentStationsQuery = useAsync(
    ({ signal }) => resolveStationNames(recentStationIds ? recentStationIds.split(',') : [], { signal }),
    [recentStationIds],
    { enabled: Boolean(recentStationIds) },
  );
  const recentStationNames = recentStationsQuery.data ?? {};

  // Live ride clock: ticks from the server-stamped start time while a ride is
  // actually rolling, so the pill/fare advance without a refetch.
  const rideStartMs = activeRental?.actual_start_time ? Date.parse(activeRental.actual_start_time) : NaN;
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!Number.isFinite(rideStartMs)) return undefined;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [rideStartMs]);
  const liveElapsedSeconds = Number.isFinite(rideStartMs)
    ? Math.max(0, Math.floor((nowMs - rideStartMs) / 1000))
    : (activeRental?.elapsed_seconds ?? null);
  const isRolling = activeRental?.status === 'IN_RENT' || activeRental?.status === 'RETURN_PENDING';
  // Live pill clock/fare go through the canonical rentalLifecycle/billing
  // derivations (display-only estimates; the server settles at return).
  const liveElapsedClock = formatElapsedPillClock(liveElapsedSeconds);
  const runningFare = isRolling ? estimateFareVnd(
    {
      first30MinutesPrice: activeRental?.first_30_minutes_price_snapshot,
      extraMinutePrice: activeRental?.extra_minute_price_snapshot,
    },
    liveElapsedSeconds ?? undefined,
  ) : null;
  const batteryPercent = activeRental
    ? (() => {
      const raw = allVehicles.find((v) => String(v.id) === String(activeRental.vehicle_id))?.battery_percent;
      const n = Number(raw);
      return raw != null && Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : null;
    })()
    : null;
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
      </header>

      {loading && (
        <div className="dash-skeleton" role="status" aria-label="Đang tải tổng quan">
          <div className="customer-card dash-loading"><span className="skeleton-line" style={{ width: '45%' }} /><span className="skeleton-line short" /></div>
          <KpiRow skeleton count={4} />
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
            {isRolling && liveElapsedClock != null ? (
              <span className="customer-status-badge dash-live-pill">
                <span className="dash-live-dot" aria-hidden="true" />
                Đang trong chuyến đi • {liveElapsedClock}
              </span>
            ) : (
              <StatusBadge status={activeRental.status} />
            )}
            <h2>{activeRental.vehicle_name || vehicleNames[String(activeRental.vehicle_id)] || 'Xe của bạn'}</h2>
            <p className="dash-hero-sub">
              {isRolling ? (
                <>
                  {origin?.name ? `Nhận xe tại ${origin.name}` : `Nhận xe tại trạm #${activeRental.pickup_station_id}`}
                  {runningFare != null ? ` • Chi phí tạm tính: ${formatMoney(runningFare)}` : ''}
                  {activeRental.actual_start_time ? ` • Bắt đầu ${formatDateTime(activeRental.actual_start_time)}` : ''}
                </>
              ) : (
                <>
                  {origin?.name ? `${origin.name}${origin.address ? ` · ${origin.address}` : ''}` : `Trạm nhận xe #${activeRental.pickup_station_id}`}
                  {activeRental.actual_start_time ? ` · Bắt đầu ${formatDateTime(activeRental.actual_start_time)}` : ''}
                </>
              )}
            </p>
            {isRolling && batteryPercent != null && (
              <div className="dash-meter">
                <span className="dash-meter-label">
                  <Icon name="battery" size={16} /> {batteryPercent}% Pin
                </span>
                <div
                  className="dash-meter-bar"
                  role="progressbar"
                  aria-label="Pin xe"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={batteryPercent}
                >
                  {Array.from({ length: 10 }, (_, i) => (
                    <span key={i} className={`dash-meter-seg${i < Math.round(batteryPercent / 10) ? ' is-filled' : ''}`} />
                  ))}
                </div>
              </div>
            )}
            {activeIncident && (
              <p className="dash-hero-sub">
                Chuyến này đang bị chặn thuê mới cho đến khi hồ sơ sự cố được giải quyết. Nghĩa vụ bồi thường (nếu có) được nhân viên chốt theo quy trình. Liên hệ Hỗ trợ để biết chi tiết hồ sơ của bạn.
              </p>
            )}
            <div className="dash-hero-actions">
              {activeIncident ? (
                <Link className="btn btn-primary" to="/app/support"><Icon name="messageCircle" size={16} /> Liên hệ Hỗ trợ về sự cố</Link>
              ) : activeRental.status === 'IN_RENT' ? (
                <>
                  <Link className="btn btn-primary" to="/app/rentals" title="Mở chuyến đi để thao tác với xe"><Icon name="key" size={16} /> Tạm khóa xe</Link>
                  <Link className="btn btn-outline" to="/app/rentals"><Icon name="pin" size={16} /> Trả xe tại trạm</Link>
                </>
              ) : (
                <Link className="btn btn-primary" to="/app/rentals">
                  Xem chuyến đi <Icon name="arrowRight" size={16} />
                </Link>
              )}
              {activeRental.status === 'RESERVED' && directionsUrl && (
                <a
                  className="btn btn-outline"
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
            <span className={`customer-status-badge ${verified ? 'tone-success' : pendingKyc ? 'tone-warning' : 'tone-neutral'}`}>
              {verified ? 'Sẵn sàng thuê xe' : pendingKyc ? 'Đang chờ duyệt giấy tờ' : 'Cần hoàn thiện giấy tờ'}
            </span>
            <h2>{verified ? 'Thuê một chiếc xe mới' : pendingKyc ? 'Giấy tờ đang được duyệt' : 'Hoàn thiện giấy tờ để thuê xe'}</h2>
            <p className="dash-hero-sub">
              {verified
                ? 'Chọn xe trên bản đồ, xe được giữ 30 phút tới khi nhân viên bàn giao'
                : pendingKyc
                  ? 'Nhân viên sẽ duyệt giấy tờ của bạn. Khi được duyệt, bạn giữ xe ngay trên bản đồ.'
                  : 'Đăng ký và xác thực giấy tờ 2 bước trong hồ sơ trước khi thuê chuyến đầu tiên.'}
            </p>
            <div className="dash-hero-actions">
              {verified ? (
                <>
                  <Link className="btn btn-primary" to="/app/map"><Icon name="pin" size={16} /> Tìm trạm & xe</Link>
                  <Link className="btn btn-outline" to="/app/rentals"><Icon name="bike" size={16} /> Thuê xe ngay</Link>
                </>
              ) : pendingKyc ? (
                <Link className="btn btn-primary" to="/app/map"><Icon name="pin" size={16} /> Xem bản đồ trạm</Link>
              ) : (
                <>
                  <Link className="btn btn-primary" to="/app/profile?tab=documents"><Icon name="fileText" size={16} /> Xác minh giấy tờ</Link>
                  <Link className="btn btn-outline" to="/app/map"><Icon name="pin" size={16} /> Xem bản đồ trạm</Link>
                </>
              )}
            </div>
          </div>
          <div className="dash-hero-side" aria-hidden="true">
            <Icon name="bike" size={92} />
          </div>
        </section>
      )}

      {!loading && (
        <>
          <KpiRow
            className="ev-stagger"
            ariaLabel="Chỉ số cá nhân"
            items={[
              {
                label: 'Số dư ví',
                value: walletOk && wallet ? formatMoney(wallet.balance) : '—',
                detail: walletOk ? (wallet?.status === 'ACTIVE' ? 'Ví đang hoạt động' : wallet?.status || 'Ví đang hoạt động') : 'Xem tại Ví',
                href: '/app/wallet',
                modifier: 'balance',
                spotlight: true,
              },
              {
                label: 'Giấy tờ KYC',
                value: documents == null ? '—' : verified ? 'Đã duyệt' : pendingKyc ? 'Chờ duyệt' : 'Chưa có',
                detail: verified ? 'Sẵn sàng thuê xe' : pendingKyc ? 'Đang chờ nhân viên duyệt' : 'Hoàn thiện để thuê xe',
                href: '/app/profile?tab=documents',
                modifier: 'kyc',
                verified: Boolean(verified),
                spotlight: true,
              },
              {
                label: 'Chuyến đã thuê',
                value: !rentalsOk ? '—' : (totalTrips != null && Number.isFinite(totalTrips) ? totalTrips : rentals.length),
                detail: rentalsOk ? 'Lịch sử & hóa đơn' : 'Chưa tải được',
                href: '/app/history',
                spotlight: true,
              },
              {
                label: 'Ưu đãi',
                value: promosOk ? `${promotions.length} mã` : '—',
                detail: !promosOk ? 'Không tải được' : (promotions.length ? promoDiscount(promotions[0]) : 'Chưa có ưu đãi'),
              },
            ]}
          />

          <div className="dash-grid">
            <section className="customer-card dash-panel" aria-label="Chuyến gần đây">
              <div className="dash-panel-head">
                <h2>Chuyến gần đây</h2>
                <Link className="dash-panel-link" to="/app/history">Tất cả <Icon name="arrowRight" size={14} /></Link>
              </div>
              {recentTrips.length === 0 ? (
                <div className="dash-empty">
                  <span className="dash-empty-icon" aria-hidden="true"><Icon name="bike" size={22} /></span>
                  <h3>Chưa có chuyến đi nào</h3>
                  <p>Chọn một chiếc xe trên bản đồ trạm để bắt đầu hành trình</p>
                  <Link className="btn btn-outline" to="/app/map"><Icon name="pin" size={16} /> Mở bản đồ trạm</Link>
                </div>
              ) : (
                <ul className="dash-recent">
                  {recentTrips.map((item) => (
                    <li key={item.id}>
                      <Link className="dash-recent-row" to={`/app/history?rentalId=${encodeURIComponent(String(item.id))}`}>
                        <span className="dash-recent-main">
                          <strong>{item.vehicle_name || vehicleNames[String(item.vehicle_id)] || item.vehicle_id}</strong>
                          <small>{recentStationNames[String(item.pickup_station_id)] || formatDateTime(item.created_at)}</small>
                        </span>
                        <StatusBadge status={item.status} />
                        <strong className="dash-recent-amount">{formatMoney(item.total_price)}</strong>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="customer-card dash-panel" aria-label="Thao tác nhanh">
              <h2>Thao tác nhanh</h2>
              <div className="dash-actions">
                <Link to="/app/wallet"><Icon name="wallet" size={18} /><span>Nạp tiền vào ví</span><Icon name="chevronRight" size={16} className="dash-action-chevron" /></Link>
                <Link to="/app/profile"><Icon name="idCard" size={18} /><span>Xác minh giấy tờ KYC</span><Icon name="chevronRight" size={16} className="dash-action-chevron" /></Link>
                <Link to="/app/wallet#vouchers"><Icon name="gift" size={18} /><span>Áp dụng mã ưu đãi</span><Icon name="chevronRight" size={16} className="dash-action-chevron" /></Link>
                <Link to="/app/support"><Icon name="messageCircle" size={18} /><span>Hỗ trợ &amp; báo cáo sự cố</span><Icon name="chevronRight" size={16} className="dash-action-chevron" /></Link>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

