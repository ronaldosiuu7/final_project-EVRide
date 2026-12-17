import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../lib/icons.jsx';
import { useAuth } from '../../lib/auth.jsx';

const links = [
  { href: '#stations', label: 'Trạm xe' },
  { href: '#vehicles', label: 'Dòng xe' },
  { href: '#how', label: 'Hướng dẫn' },
  { href: '#pricing', label: 'Bảng giá' },
  { href: '#offers', label: 'Ưu đãi' },
  { href: '#faq', label: 'Hỗ trợ' },
];

function shortName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : 'Khách';
}

function AccountChip({ user }) {
  const isCustomer = user?.role === 'CUSTOMER';
  const isOps = user?.role === 'STAFF' || user?.role === 'MANAGER';
  if (isCustomer) {
    return (
      <Link className="nav-user" to="/app">
        <Icon name="user" size={16} />
        <span>{shortName(user.name)}</span>
      </Link>
    );
  }
  if (isOps) {
    return (
      <Link className="nav-user" to="/admin">
        <Icon name="user" size={16} />
        <span>Vận hành ({shortName(user?.name)})</span>
      </Link>
    );
  }
  return <span className="nav-user"><Icon name="user" size={16} /><span>{shortName(user?.name)}</span></span>;
}

export default function Navbar() {
  const { status, user, openAuth, setReturnTo } = useAuth();
  const [scrolled, setScrolled] = useState(false);
  const [drawer, setDrawer] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!drawer || typeof document === 'undefined') return undefined;
    const onKey = (event) => { if (event.key === 'Escape') setDrawer(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawer]);

  const authButtons = (mobile = false) => (status === 'authenticated' ? (
    mobile ? null : <AccountChip user={user} />
  ) : (
    <>
      <button className={`btn btn-ghost ${mobile ? 'btn-block' : 'btn-sm'}`} type="button" onClick={() => { setDrawer(false); setReturnTo(null); openAuth({ mode: 'login' }); }}>
        Đăng nhập
      </button>
      <button className={`btn btn-primary ${mobile ? 'btn-block' : 'btn-sm'}`} type="button" onClick={() => { setDrawer(false); setReturnTo(null); openAuth({ mode: 'register' }); }}>
        Đăng ký
      </button>
    </>
  ));

  return (
    <>
      <header className={`site-header ${scrolled ? 'is-scrolled' : ''}`}>
        <div className="container nav-inner">
          <a className="brand" href="#top" aria-label="EVRide — về đầu trang">
            <span className="brand-mark"><Icon name="bolt" size={22} /></span>
            <span className="brand-text" translate="no">EVRide</span>
          </a>
          <nav className="nav-links" aria-label="Điều hướng chính">
            {links.map((link) => <a className="nav-link" href={link.href} key={link.href}>{link.label}</a>)}
            <Link className="nav-link" to="/map">Bản đồ trạm</Link>
          </nav>
          <div className="nav-actions">
            {authButtons()}
            <button
              className="btn btn-icon btn-outline nav-toggle"
              type="button"
              aria-label={drawer ? 'Đóng menu' : 'Mở menu'}
              aria-expanded={drawer}
              aria-controls="mobile-nav"
              onClick={() => setDrawer((value) => !value)}
            >
              <Icon name={drawer ? 'close' : 'menu'} size={20} />
            </button>
          </div>
        </div>
      </header>
      <div className={`mobile-drawer ${drawer ? 'is-open' : ''}`} id="mobile-nav" aria-hidden={!drawer} inert={drawer ? undefined : ''}>
        <nav aria-label="Điều hướng di động">
          {links.map((link) => (
            <a className="nav-link" href={link.href} key={link.href} onClick={() => setDrawer(false)}>{link.label}</a>
          ))}
          <Link className="nav-link" to="/map" onClick={() => setDrawer(false)}>Bản đồ trạm</Link>
        </nav>
        {status !== 'authenticated' && <div className="mobile-drawer-actions">{authButtons(true)}</div>}
      </div>
    </>
  );
}
