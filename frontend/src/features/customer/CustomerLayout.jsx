import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth.jsx';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { labelForRentalStatus, selectActiveRental, useHoldCountdown } from './rentalLifecycle.js';

const navItems = [
  { to: '/app', label: 'Tổng quan', icon: 'grid', end: true, group: 'Chính' },
  { to: '/app/map', label: 'Bản đồ trạm', icon: 'pin', group: 'Chính' },
  { to: '/app/rentals', label: 'Thuê xe & chuyến đi', icon: 'bike', group: 'Chính' },
  { to: '/app/wallet', label: 'Ví & giao dịch', icon: 'wallet', group: 'Tài chính' },
  { to: '/app/history', label: 'Lịch sử & hóa đơn', icon: 'receipt', group: 'Tài chính' },
  { to: '/app/profile', label: 'Hồ sơ & giấy tờ', icon: 'fileText', group: 'Tài khoản' },
  { to: '/app/support', label: 'Hỗ trợ & FAQ', icon: 'messageCircle', group: 'Tài khoản' },
];


export default function CustomerLayout() {
  const { user, signOut, notice, clearNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const toggleRef = useRef(null);
  const drawerRef = useRef(null);

  // Topbar snapshot: wallet + KYC + active trip. Failures are non-blocking —
  // the destination page owns the full error/retry state. Refetched on every
  // route change so top-up / KYC submission / cancel are reflected without F5.
  const walletQuery = useAsync(
    async ({ signal }) => (await api.getWallet({ signal })).data?.balance ?? null,
    [location.pathname],
  );
  const documentsQuery = useAsync(
    async ({ signal }) => {
      const docs = (await api.getDocuments({ page: 1, page_size: 100 }, { signal })).data || [];
      return docs.some((d) => d.verified_status === 'VERIFIED')
        ? null
        : (docs.some((d) => d.verified_status === 'PENDING') ? 'Chờ duyệt' : 'Chưa xác minh');
    },
    [location.pathname],
  );
  const rentalsQuery = useAsync(
    async ({ signal }) => selectActiveRental((await api.getRentals({ page: 1, page_size: 20 }, { signal })).data || []),
    [location.pathname],
  );
  const walletBalance = walletQuery.data ?? null;
  const kycBadge = documentsQuery.data ?? null;
  const activeRental = rentalsQuery.data ?? null;
  const loadSnapshot = useCallback(() => {
    walletQuery.reload();
    documentsQuery.reload();
    rentalsQuery.reload();
  }, [walletQuery.reload, documentsQuery.reload, rentalsQuery.reload]);

  const holdCountdown = useHoldCountdown(
    activeRental?.status === 'RESERVED' ? activeRental.expires_at : null,
    { onExpired: loadSnapshot },
  );

  useEffect(() => {
    if (!drawerOpen) return undefined;
    drawerRef.current?.querySelector('a')?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') {
        setDrawerOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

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

  const pageTitle = [...navItems]
    .filter((item) => (item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)))
    .sort((a, b) => b.to.length - a.to.length)[0]?.label || 'Khu vực khách hàng';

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
              <small>{kycBadge || 'Khách hàng EVRide'}</small>
            </span>
          </div>
          <button className="customer-logout" type="button" onClick={handleLogout}><Icon name="logout" size={17} /> <span className="customer-nav-label">Đăng xuất</span></button>
        </div>
      </aside>

      <div className="customer-body">
        <header className="customer-topbar">
          <button
            ref={toggleRef}
            className="customer-menu-toggle"
            type="button"
            aria-label={drawerOpen ? 'Đóng menu' : 'Mở menu'}
            aria-expanded={drawerOpen}
            aria-controls="customer-mobile-nav"
            onClick={() => setDrawerOpen((value) => !value)}
          >
            <Icon name={drawerOpen ? 'close' : 'menu'} size={21} />
          </button>
          <span className="customer-topbar-title">{pageTitle}</span>
          <span className="customer-topbar-actions">
            {activeRental && (
              <Link className="customer-active-chip" to="/app/rentals">
                <span className="customer-active-dot" aria-hidden="true" />
                {labelForRentalStatus(activeRental.status)}
                {activeRental.status === 'RESERVED' && holdCountdown.label && (
                  <strong role="timer">{holdCountdown.label}</strong>
                )}
              </Link>
            )}
            {kycBadge && (
              <Link className="customer-kyc-badge" to="/app/profile?tab=documents">
                <Icon name="shield" size={14} /> {kycBadge}
              </Link>
            )}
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
          aria-controls="customer-mobile-nav"
          onClick={() => setDrawerOpen(true)}
        >
          <Icon name="menu" size={21} />
          <span>Thêm</span>
        </button>
      </nav>

      <button
        className={`customer-drawer-backdrop ${drawerOpen ? 'is-open' : ''}`}
        type="button" aria-label="Đóng menu" aria-hidden={!drawerOpen}
        inert={drawerOpen ? undefined : ''}
        onClick={() => setDrawerOpen(false)}
      />
      {notice && (
        <div className="customer-toast" role="status" aria-live="polite">
          <Icon name="checkCircle" size={18} />
          <span>{notice.text}</span>
          <button type="button" aria-label="Đóng thông báo" onClick={clearNotice}><Icon name="close" size={16} /></button>
        </div>
      )}
      <div
        ref={drawerRef}
        className={`customer-mobile-nav ${drawerOpen ? 'is-open' : ''}`}
        id="customer-mobile-nav"
        aria-hidden={!drawerOpen}
        inert={drawerOpen ? undefined : ''}
      >
        <div className="customer-mobile-head">
          <span className="customer-role">{user?.role || 'CUSTOMER'}</span>
          <strong>{user?.name || 'Khách hàng'}</strong>
        </div>
        <nav className="customer-nav" aria-label="Điều hướng khách hàng di động">{navLinks(true)}</nav>
        <div className="customer-sidebar-foot">
          <button className="customer-logout" type="button" onClick={handleLogout}><Icon name="logout" size={17} /> Đăng xuất</button>
        </div>
      </div>
    </div>
  );
}
