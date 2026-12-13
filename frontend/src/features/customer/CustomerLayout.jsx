import React, { useCallback, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth.jsx';
import { invalidateDocuments, invalidateRentals, invalidateWallet, useDocuments, useRentals, useWallet } from '../../lib/customerResources.js';
import { formatMoney } from '../../lib/format.js';
import { Overlay } from '../../lib/overlay.jsx';
import { Icon } from '../../lib/icons.jsx';
import { labelForRentalStatus } from '../../lib/statusVocabulary.js';
import { selectActiveRental } from './rentalLifecycle.js';
import { ThemeToggle } from '../../lib/theme.jsx';
import { Skeleton } from '../../lib/primitives.jsx';
import { HoldCountdown } from './shared.jsx';

const navItems = [
  { to: '/app', label: 'Tổng quan', icon: 'grid', end: true, group: 'Chính' },
  { to: '/app/map', label: 'Bản đồ trạm', icon: 'pin', group: 'Chính' },
  { to: '/app/rentals', label: 'Thuê xe & chuyến đi', icon: 'bike', group: 'Chính' },
  { to: '/app/wallet', label: 'Ví & giao dịch', icon: 'wallet', group: 'Tài chính' },
  { to: '/app/history', label: 'Lịch sử & hóa đơn', icon: 'receipt', group: 'Tài chính' },
  { to: '/app/profile', label: 'Hồ sơ & giấy tờ', icon: 'fileText', group: 'Tài khoản' },
  { to: '/app/support', label: 'Hỗ trợ & FAQ', icon: 'messageCircle', group: 'Tài khoản' },
];


export function CustomerShellSkeleton() {
  return (
    <div className="customer-app">
      <aside className="customer-sidebar" aria-hidden="true">
        <span className="customer-brand">
          <span className="customer-brand-mark"><Icon name="bolt" size={21} /></span>
          <span className="customer-brand-text">EVRide</span>
        </span>
        <div className="customer-skel-nav">
          {navItems.map((item, index) => (
            <span key={item.to} className={`customer-skel-bar${index === 0 ? ' is-active' : ''}`} />
          ))}
        </div>
      </aside>
      <div className="customer-body">
        <header className="customer-topbar" aria-hidden="true">
          <span className="customer-skel-pill" />
        </header>
        <main className="customer-content">
          <div className="customer-session-loading" role="status" aria-live="polite">
            <span className="customer-session-spinner"><Icon name="refresh" size={24} /></span>
            <p>Đang khôi phục phiên của bạn…</p>
          </div>
          <div aria-hidden="true"><Skeleton count={3} /></div>
        </main>
      </div>
      <div className="customer-skel-bottomnav" aria-hidden="true">
        {navItems.slice(0, 5).map((item) => <span key={item.to} className="customer-skel-bar" />)}
      </div>
    </div>
  );
}

export default function CustomerLayout() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Topbar snapshot: wallet + KYC + active trip. Failures are non-blocking —
  // the destination page owns the full error/retry state. Shared resource
  // cache: pages invalidate after their own mutations (top-up, KYC, cancel…),
  // so the topbar converges without refetching on every route change.
  const walletQuery = useWallet();
  const documentsQuery = useDocuments();
  const rentalsQuery = useRentals();
  const walletBalance = walletQuery.data?.balance ?? null;
  const documents = documentsQuery.data;
  const kycVerified = documents != null && documents.some((d) => d.verified_status === 'VERIFIED');
  const kycBadge = documents == null
    ? null
    : (kycVerified
      ? 'Đã xác minh'
      : (documents.some((d) => d.verified_status === 'PENDING') ? 'Chờ duyệt' : 'Chưa xác minh'));
  const activeRental = rentalsQuery.data ? selectActiveRental(rentalsQuery.data) : null;
  const loadSnapshot = useCallback(() => {
    invalidateWallet();
    invalidateDocuments();
    invalidateRentals();
  }, []);

  const handleLogout = async () => {
    await signOut();
    setDrawerOpen(false);
    navigate('/');
  };

  const navLinks = (mobile = false) => {
    let lastGroup = null;
    return navItems.map((item) => {
      const showGroup = !mobile && item.group !== lastGroup;
      lastGroup = item.group;
      return (
        <React.Fragment key={item.to}>
          {showGroup && <span className="customer-nav-group" aria-hidden="true">{item.group}</span>}
          <NavLink
            to={item.to}
            end={item.end}
            className={({ isActive }) => `customer-nav-link ${isActive ? 'is-active' : ''}`}
            onClick={mobile ? () => setDrawerOpen(false) : undefined}
          >
            <Icon name={item.icon} size={18} />
            <span className="customer-nav-label">{item.label}</span>
            {item.to === '/app/rentals' && activeRental && (
              <span className="customer-nav-dot" role="img" aria-label={`Đang có chuyến: ${labelForRentalStatus(activeRental.status)}`} />
            )}
          </NavLink>
        </React.Fragment>
      );
    });
  };

  const bottomItems = [
    { ...navItems[0], short: 'Tổng quan' },
    { ...navItems[1], short: 'Bản đồ' },
    { ...navItems[2], short: 'Thuê xe' },
    { ...navItems[3], short: 'Ví' },
  ];

  return (
    <div className="customer-app">
      <aside className="customer-sidebar">
        <Link className="customer-brand" to="/" aria-label="EVRide — về trang chủ">
          <span className="customer-brand-mark"><Icon name="bolt" size={21} /></span>
          <span className="customer-brand-text">EVRide</span>
        </Link>
        <nav className="customer-nav" aria-label="Điều hướng khách hàng">{navLinks()}</nav>
        <div className="customer-sidebar-foot">
          <div className="customer-user-card">
            <span className="customer-user-avatar" aria-hidden="true">{(user?.name || 'K')[0].toUpperCase()}</span>
            <span className="customer-user-meta">
              <strong>{user?.name || 'Khách hàng'}</strong>
              <small>{documents != null && !kycVerified ? kycBadge : 'Khách hàng EVRide'}</small>
            </span>
          </div>
          <button className="customer-logout" type="button" onClick={handleLogout}><Icon name="logout" size={17} /> <span className="customer-nav-label">Đăng xuất</span></button>
        </div>
      </aside>

      <div className="customer-body">
        <header className="customer-topbar">
          <button
            className="customer-menu-toggle"
            type="button"
            aria-label={drawerOpen ? 'Đóng menu' : 'Mở menu'}
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen((value) => !value)}
          >
            <Icon name={drawerOpen ? 'close' : 'menu'} size={21} />
          </button>
          <span className="customer-topbar-actions">
            {activeRental && (
              <Link className="customer-active-chip" to="/app/rentals">
                <span className="customer-active-dot" aria-hidden="true" />
                {labelForRentalStatus(activeRental.status)}
                <HoldCountdown
                  variant="chip"
                  expiresAt={activeRental.status === 'RESERVED' ? activeRental.expires_at : null}
                  onExpired={loadSnapshot}
                />
              </Link>
            )}
            {kycBadge && (
              <Link className={`customer-kyc-badge${kycVerified ? ' is-verified' : ''}`} to="/app/profile?tab=documents">
                <Icon name="shield" size={14} /> {kycBadge}
              </Link>
            )}
            <ThemeToggle />
            <Link className="customer-wallet-pill" to="/app/wallet" aria-label="Đi tới Ví và giao dịch">
              <Icon name="wallet" size={16} />
              <strong>{walletBalance != null ? formatMoney(walletBalance) : '—'}</strong>
            </Link>
            <span className="customer-user-chip"><Icon name="user" size={16} /> {user?.name || 'Khách hàng'}</span>
          </span>
        </header>
        <main className="customer-content">
          <div
            key={location.pathname}
            className={`customer-route-stage ${['/app/map', '/app/rentals'].includes(location.pathname) ? 'is-map-route' : ''}`}
          >
            <Outlet />
          </div>
        </main>
      </div>

      <nav className="customer-bottom-nav" aria-label="Điều hướng chính di động">
        {bottomItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => `customer-bottom-link ${item.to === '/app/rentals' ? 'is-emphasis' : ''} ${isActive ? 'is-active' : ''}`}
          >
            <Icon name={item.icon} size={21} />
            <span>{item.short}</span>
            {item.to === '/app/rentals' && activeRental && <span className="customer-nav-dot" aria-hidden="true" />}
          </NavLink>
        ))}
        <button
          type="button"
          className="customer-bottom-link"
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen(true)}
        >
          <Icon name="menu" size={21} />
          <span>Thêm</span>
        </button>
      </nav>

      <Overlay
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        label="Menu khách hàng"
        className="sheet customer-drawer-panel"
      >
        <div className="customer-mobile-nav">
          <div className="customer-mobile-head">
            <span className="customer-role">{user?.role || 'CUSTOMER'}</span>
            <strong>{user?.name || 'Khách hàng'}</strong>
          </div>
          <nav className="customer-nav" aria-label="Điều hướng khách hàng di động">{navLinks(true)}</nav>
          <div className="customer-sidebar-foot">
            <button className="customer-logout" type="button" onClick={handleLogout}><Icon name="logout" size={17} /> Đăng xuất</button>
          </div>
        </div>
      </Overlay>
    </div>
  );
}
