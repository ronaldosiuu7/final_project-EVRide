import React, { useCallback, useState } from 'react';
// Customer styles, split by surface. Import order is cascade order —
// preserved from the former single customer.css (rentals legacy loads
// early, rentals-live last, after the audit/state chunks between them).
import '../../styles/customer/customer-shell.css';
import '../../styles/customer/customer-profile.css';
import '../../styles/customer/customer-rentals-legacy.css';
import '../../styles/customer/customer-wallet-history.css';
import '../../styles/customer/customer-support.css';
import '../../styles/customer/customer-shell-responsive.css';
import '../../styles/customer/customer-dashboard.css';
import '../../styles/customer/customer-audit.css';
import '../../styles/customer/customer-station-map.css';
import '../../styles/customer/customer-rentals-live.css';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useSession } from '../../lib/auth.jsx';
import { invalidateDocuments, invalidateRentals, invalidateWallet, useDocuments, useRentals, useWallet } from '../../lib/customerResources.js';
import { formatMoney } from '../../lib/format.js';
import { Overlay } from '../../lib/overlay.jsx';
import { Icon } from '../../lib/icons.jsx';
import { resolveStatus } from '../../lib/statusVocabulary.js';
import { selectActiveRental } from './rentalLifecycle.js';
import { ThemeToggle } from '../../lib/theme.jsx';
import { HoldCountdown, kycStage } from './shared.jsx';

const navItems = [
  { to: '/app', label: 'Tổng quan', icon: 'grid', end: true, group: 'Chính' },
  { to: '/app/map', label: 'Bản đồ trạm', icon: 'pin', group: 'Chính' },
  { to: '/app/rentals', label: 'Thuê xe & chuyến đi', icon: 'bike', group: 'Chính' },
  { to: '/app/wallet', label: 'Ví & giao dịch', icon: 'wallet', group: 'Tài chính' },
  { to: '/app/history', label: 'Lịch sử & hóa đơn', icon: 'receipt', group: 'Tài chính' },
  { to: '/app/profile', label: 'Hồ sơ & giấy tờ', icon: 'fileText', group: 'Tài khoản' },
  { to: '/app/support', label: 'Hỗ trợ & FAQ', icon: 'messageCircle', group: 'Tài khoản' },
];

// Consecutive group runs, derived once (no per-render mutation).
const NAV_GROUPS = navItems.reduce((groups, item) => {
  const last = groups[groups.length - 1];
  if (last && last.group === item.group) last.items.push(item);
  else groups.push({ group: item.group, items: [item] });
  return groups;
}, []);

// Mobile bottom bar: first four destinations + "Thêm" (drawer). Short
// labels keyed by destination so reordering navItems cannot silently
// detach a label from its route.
const BOTTOM_SHORT_LABELS = {
  '/app': 'Tổng quan',
  '/app/map': 'Bản đồ',
  '/app/rentals': 'Thuê xe',
  '/app/wallet': 'Ví',
};
const BOTTOM_ITEMS = navItems.slice(0, 4).map((item) => ({
  ...item,
  short: BOTTOM_SHORT_LABELS[item.to] ?? item.label,
}));

// Routes whose content animates as a map stage on navigation.
const MAP_ROUTE_PATHS = new Set(['/app/map', '/app/rentals']);

function NavLinks({ mobile = false, onNavigate, activeRental }) {
  const link = (item) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.end}
      className={({ isActive }) => `customer-nav-link ${isActive ? 'is-active' : ''}`}
      onClick={mobile ? onNavigate : undefined}
    >
      <Icon name={item.icon} size={18} />
      <span className="customer-nav-label">{item.label}</span>
      {item.to === '/app/rentals' && activeRental && (
        <span className="customer-nav-dot" role="img" aria-label={`Đang có chuyến: ${resolveStatus('rental', activeRental.status).label}`} />
      )}
    </NavLink>
  );
  if (mobile) return navItems.map(link);
  return NAV_GROUPS.map((group) => (
    <React.Fragment key={group.group}>
      <span className="customer-nav-group" aria-hidden="true">{group.group}</span>
      {group.items.map(link)}
    </React.Fragment>
  ));
}


export default function CustomerLayout() {
  const { user, signOut } = useSession();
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
  const kyc = kycStage(documents);
  const kycVerified = kyc.verified;
  const kycBadge = documents == null
    ? null
    : (kyc.state === 'verified'
      ? 'Đã xác minh'
      : (kyc.state === 'pending' ? 'Chờ duyệt' : 'Chưa xác minh'));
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

  return (
    <div className="customer-app">
      <aside className="customer-sidebar">
        <Link className="customer-brand" to="/" aria-label="EVRide — về trang chủ">
          <span className="customer-brand-mark"><Icon name="bolt" size={21} /></span>
          <span className="customer-brand-text">EVRide</span>
        </Link>
        <nav className="customer-nav" aria-label="Điều hướng khách hàng"><NavLinks activeRental={activeRental} /></nav>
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
                {resolveStatus('rental', activeRental.status).label}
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
            className={`customer-route-stage ${MAP_ROUTE_PATHS.has(location.pathname) ? 'is-map-route' : ''}`}
          >
            <Outlet />
          </div>
        </main>
      </div>

      <nav className="customer-bottom-nav" aria-label="Điều hướng chính di động">
        {BOTTOM_ITEMS.map((item) => (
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
          <nav className="customer-nav" aria-label="Điều hướng khách hàng di động"><NavLinks mobile activeRental={activeRental} onNavigate={() => setDrawerOpen(false)} /></nav>
          <div className="customer-sidebar-foot">
            <button className="customer-logout" type="button" onClick={handleLogout}><Icon name="logout" size={17} /> Đăng xuất</button>
          </div>
        </div>
      </Overlay>
    </div>
  );
}
