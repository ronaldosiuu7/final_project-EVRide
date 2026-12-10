import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth.jsx';
import { api } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { ACTIVE_RENTAL_STATUSES, RENTAL_STATUS_LABELS, formatHoldCountdown as holdCountdown } from './shared.jsx';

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
  const [walletBalance, setWalletBalance] = useState(null);
  const [kycBadge, setKycBadge] = useState(null);
  const [activeRental, setActiveRental] = useState(null);
  const [now, setNow] = useState(Date.now());
  const toggleRef = useRef(null);
  const drawerRef = useRef(null);

  // Topbar snapshot: wallet + KYC + active trip. Failures are non-blocking —
  // the destination page owns the full error/retry state. Refetched on every
  // route change so top-up / KYC submission / cancel are reflected without F5.
  const expiredRef = useRef(null);
  const loadSnapshot = useCallback(() => {
    Promise.allSettled([
      api.getWallet(),
      api.getDocuments({ page: 1, page_size: 100 }),
      api.getRentals({ page: 1, page_size: 20 }),
    ]).then(([walletRes, docsRes, rentalsRes]) => {
      if (walletRes.status === 'fulfilled') setWalletBalance(walletRes.value.data?.balance ?? null);
      if (docsRes.status === 'fulfilled') {
        const docs = docsRes.value.data || [];
        setKycBadge(docs.some((d) => d.verified_status === 'VERIFIED')
          ? null
          : (docs.some((d) => d.verified_status === 'PENDING') ? 'Chờ duyệt' : 'Chưa xác minh'));
      }
      if (rentalsRes.status === 'fulfilled') {
        setActiveRental((rentalsRes.value.data || []).find((r) => ACTIVE_RENTAL_STATUSES.includes(r.status)) || null);
      }
    });
  }, []);

  useEffect(() => { loadSnapshot(); }, [loadSnapshot, location.pathname]);

  useEffect(() => {
    if (activeRental?.status !== 'RESERVED') return undefined;
    setNow(Date.now());
    const timer = setInterval(() => {
      const nowMs = Date.now();
      setNow(nowMs);
      const expires = Date.parse(activeRental.expires_at || '');
      if (Number.isFinite(expires) && nowMs >= expires && expiredRef.current !== activeRental.id) {
        expiredRef.current = activeRental.id;
        loadSnapshot();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [activeRental?.status, activeRental?.id, activeRental?.expires_at, loadSnapshot]);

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
              <span className="customer-nav-dot" role="img" aria-label={`Đang có chuyến: ${RENTAL_STATUS_LABELS[activeRental.status] || ''}`} />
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
          <Link className="customer-back-link" to="/"><Icon name="arrowRight" size={16} /> <span className="customer-nav-label">Về Landing Page</span></Link>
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
                {RENTAL_STATUS_LABELS[activeRental.status] || activeRental.status}
                {activeRental.status === 'RESERVED' && holdCountdown(activeRental.expires_at, now) && (
                  <strong role="timer">{holdCountdown(activeRental.expires_at, now)}</strong>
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
          <Link className="customer-back-link" to="/" onClick={() => setDrawerOpen(false)}><Icon name="home" size={16} /> Về Landing Page</Link>
          <button className="customer-logout" type="button" onClick={handleLogout}><Icon name="logout" size={17} /> Đăng xuất</button>
        </div>
      </div>
    </div>
  );
}
