import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { toLatLng } from '../map/mapUtils.js';
import { ErrorState } from '../landing/ui.jsx';
import { ACTIVE_RENTAL_STATUSES as ACTIVE_STATUSES, HoldCountdown, StatusBadge } from './shared.jsx';
const INCIDENT_STATUSES = ['STOLEN', 'INCIDENT_PENDING'];

function promoDiscount(promo) {
  if (!promo) return '';
  return promo.discount_type === 'PERCENTAGE'
    ? `Giảm ${Number(promo.discount_value)}%`
    : `Giảm ${formatMoney(promo.discount_value)}`;
}

export function CustomerOverview() {
  const [rentals, setRentals] = useState([]);
  const [meta, setMeta] = useState({});
  const [wallet, setWallet] = useState(null);
  const [walletOk, setWalletOk] = useState(false);
  const [documents, setDocuments] = useState(null);
  const [promotions, setPromotions] = useState([]);
  const [vehicleNames, setVehicleNames] = useState({});
  const [promosOk, setPromosOk] = useState(false);
  const [rentalsOk, setRentalsOk] = useState(false);
  const [rentalsError, setRentalsError] = useState(null);
  const [origin, setOrigin] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback((silent = false) => {
    if (!silent) setLoading(true);
    Promise.allSettled([
      api.getRentals({ page: 1, page_size: 20 }),
      api.getWallet(),
      api.getDocuments({ page: 1, page_size: 100 }),
      api.promotions(undefined),
      api.vehicles({ page: 1, page_size: 100 }),
    ]).then(([rentalsRes, walletRes, docsRes, promosRes, vehiclesRes]) => {
      if (rentalsRes.status === 'fulfilled') {
        setRentals(rentalsRes.value.data || []);
        setMeta(rentalsRes.value.meta || {});
        setRentalsOk(true);
        setRentalsError(null);
      } else {
        setRentalsOk(false);
        setRentalsError(rentalsRes.reason || new Error('Không tải được chuyến xe.'));
      }
      if (walletRes.status === 'fulfilled') {
        setWallet(walletRes.value.data || null);
        setWalletOk(true);
      } else setWalletOk(false);
      if (docsRes.status === 'fulfilled') setDocuments(docsRes.value.data || []);
      if (promosRes.status === 'fulfilled') {
        setPromotions(promosRes.value.data || []);
        setPromosOk(true);
      } else setPromosOk(false);
      if (vehiclesRes.status === 'fulfilled') {
        setVehicleNames(Object.fromEntries((vehiclesRes.value.data || []).map((v) => [String(v.id), v.name])));
      }
      setLoading(false);
    });
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  const activeRental = rentals.find((item) => ACTIVE_STATUSES.includes(item.status)) || null;

  useEffect(() => {
    setOrigin(null);
    if (!activeRental?.pickup_station_id) return undefined;
    let alive = true;
    api.station(activeRental.pickup_station_id)
      .then(({ data }) => { if (alive) setOrigin(data); })
      .catch(() => { if (alive) setOrigin(null); });
    return () => { alive = false; };
  }, [activeRental?.id, activeRental?.pickup_station_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const recentTrips = rentals.filter((item) => !ACTIVE_STATUSES.includes(item.status)).slice(0, 5);
  const verified = documents?.some((doc) => doc.verified_status === 'VERIFIED');
  const pendingKyc = documents?.some((doc) => doc.verified_status === 'PENDING');
  const coords = toLatLng(origin);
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
        <section className={`dash-hero${INCIDENT_STATUSES.includes(activeRental.status) ? ' is-incident' : ''}`} aria-label="Chuyến xe đang hoạt động">
          <div className="dash-hero-main">
            <StatusBadge status={activeRental.status} />
            <h2>{activeRental.vehicle_name || 'Xe của bạn'} · Mã chuyến {activeRental.id}</h2>
            <p className="dash-hero-sub">
              {origin?.name ? `${origin.name}${origin.address ? ` · ${origin.address}` : ''}` : `Trạm nhận xe #${activeRental.pickup_station_id}`}
              {activeRental.actual_start_time ? ` · Bắt đầu ${formatDateTime(activeRental.actual_start_time)}` : ''}
              {activeRental.elapsed_seconds != null && activeRental.status !== 'RESERVED' ? ` · Đã đi ${Math.round(activeRental.elapsed_seconds / 60)} phút` : ''}
            </p>
            {INCIDENT_STATUSES.includes(activeRental.status) && (
              <p className="dash-hero-sub">
                Chuyến này đang bị chặn thuê mới cho đến khi hồ sơ sự cố được giải quyết. Nghĩa vụ bồi thường (nếu có) được nhân viên chốt theo quy trình. Liên hệ Hỗ trợ để biết chi tiết hồ sơ của bạn.
              </p>
            )}
            <div className="dash-hero-actions">
              {INCIDENT_STATUSES.includes(activeRental.status) ? (
                <Link className="customer-primary-link" to="/app/support"><Icon name="messageCircle" size={16} /> Liên hệ Hỗ trợ về sự cố</Link>
              ) : (
                <Link className="customer-primary-link" to="/app/rentals">
                  {activeRental.status === 'IN_RENT' ? 'Xem chuyến đi / Trả xe' : 'Xem chuyến đi'} <Icon name="arrowRight" size={16} />
                </Link>
              )}
              {activeRental.status === 'RESERVED' && coords && (
                <a
                  className="customer-secondary-link"
                  href={`https://www.google.com/maps/dir/?api=1&destination=${coords.join(',')}`}
                  target="_blank" rel="noopener noreferrer"
                >
                  <Icon name="route" size={16} /> Chỉ đường tới trạm nhận
                </a>
              )}
            </div>
          </div>
          {activeRental.status === 'RESERVED' && (
            <HoldCountdown expiresAt={activeRental.expires_at} rentalId={activeRental.id} onExpired={() => loadAll(true)} />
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
            <Link className="dash-kpi" to="/app/wallet">
              <span className="dash-kpi-label">Số dư ví</span>
              <strong>{walletOk && wallet ? formatMoney(wallet.balance) : '—'}</strong>
              <small>{walletOk ? (wallet?.status || 'Khả dụng') : 'Xem tại Ví'}</small>
            </Link>
            <Link className="dash-kpi" to="/app/profile?tab=documents">
              <span className="dash-kpi-label">Giấy tờ KYC</span>
              <strong>{documents == null ? '—' : verified ? 'Đã xác minh' : pendingKyc ? 'Chờ duyệt' : 'Chưa có'}</strong>
              <small>{verified ? 'Đủ điều kiện thuê xe' : 'Hoàn thiện để thuê xe'}</small>
            </Link>
            <Link className="dash-kpi" to="/app/history">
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
                <p className="customer-muted">Chưa có chuyến hoàn tất nào. Chuyến đầu tiên của bạn sẽ hiện tại đây.</p>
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

export function PhasePlaceholder({ title, description, phase, icon = 'grid' }) {
  return (
    <div className="customer-page">
      <header className="customer-page-head">
        <h1>{title}</h1>
        <p>{description}</p>
      </header>
      <section className="customer-placeholder">
        <span className="customer-card-icon"><Icon name={icon} size={26} /></span>
        <h2>Đang chuẩn bị</h2>
        <p>Nội dung này sẽ được triển khai ở <strong>{phase}</strong> của Issue #15.</p>
        <Link className="customer-secondary-link" to="/app">Quay về Tổng quan</Link>
      </section>
    </div>
  );
}
