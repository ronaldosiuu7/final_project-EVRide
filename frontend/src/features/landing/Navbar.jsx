import React, { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../lib/icons.jsx';
import { useAuth, isCustomer } from '../../lib/auth.jsx';
import { ThemeToggle } from '../../lib/theme.jsx';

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

// Compact station search integrated into the floating top bar (and reused
// full-width inside the mobile drawer). Submitting hands the query to
// StationsExplorer via a window event, then scrolls to the stations list.
function NavSearch({ inputId, value, onChange, onSubmit, hint }) {
  const hintId = hint ? `${inputId}-hint` : undefined;
  return (
    <form className={`nav-search${hint ? ' has-hint' : ''}`} role="search" aria-label="Tìm trạm xe nhanh" onSubmit={onSubmit}>
      <Icon name="search" size={16} className="nav-search-icon" />
      <label className="sr-only" htmlFor={inputId}>Tìm theo tên trạm hoặc địa chỉ</label>
      <input
        id={inputId}
        className="nav-search-input"
        type="search"
        value={value}
        onChange={onChange}
        placeholder="Tìm trạm…"
        autoComplete="off"
        spellCheck="false"
        maxLength={50}
        aria-invalid={hint ? true : undefined}
        aria-describedby={hintId}
      />
      <button className="nav-search-submit" type="submit" aria-label="Tìm trạm">
        <Icon name="arrowRight" size={16} />
      </button>
      {hint && <span className="nav-search-hint" id={hintId} role="status">{hint}</span>}
    </form>
  );
}

function AccountChip({ user }) {
  if (isCustomer(user)) {
    return (
      <Link className="nav-user" to="/app">
        <Icon name="user" size={16} />
        <span>{shortName(user.name)}</span>
      </Link>
    );
  }
  return <span className="nav-user"><Icon name="user" size={16} /><span>{shortName(user?.name)}</span></span>;
}

export default function Navbar() {
  const { status, user, openAuth, setReturnTo } = useAuth();
  const [pastHero, setPastHero] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [navQuery, setNavQuery] = useState('');
  const [searchHint, setSearchHint] = useState('');
  const searchId = useId().replace(/:/g, '');

  const changeNavQuery = (event) => {
    setNavQuery(event.target.value);
    if (event.target.value.trim()) setSearchHint('');
  };

  const submitNavSearch = (event) => {
    event.preventDefault();
    const q = navQuery.trim();
    if (!q) {
      setSearchHint('Nhập tên trạm hoặc địa chỉ để tìm.');
      return;
    }
    setSearchHint('');
    window.dispatchEvent(new CustomEvent('evride:station-search', { detail: { q } }));
    setDrawer(false);
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('stations')?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  };

  // Glass state follows the Hero sentinel (Hero bottom), not raw scroll depth:
  // transparent over the full-bleed image, opaque white once the sentinel
  // passes under the bar (swap lands when the hero bottom reaches the bar's
  // lower edge at 72px). IntersectionObserver alone can stall in throttled
  // or embedded previews, leaving white text stranded on pale sections —
  // so a scroll/resize listener measuring the sentinel directly is the
  // guaranteed path, with IO as the cheap idle-time trigger.
  useEffect(() => {
    const sentinel = document.querySelector('[data-hero-sentinel]');
    let rafId = null;
    const update = () => {
      rafId = null;
      if (sentinel) setPastHero(sentinel.getBoundingClientRect().top < 72);
      else setPastHero(window.scrollY > window.innerHeight * 0.75);
    };
    const schedule = () => {
      if (rafId === null) rafId = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    let observer = null;
    if (sentinel && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries) => {
        const entry = entries[0];
        if (entry) setPastHero(entry.boundingClientRect.top < 72);
      }, { rootMargin: '-72px 0px 0px 0px', threshold: 0 });
      observer.observe(sentinel);
    }
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!drawer) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') setDrawer(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawer]);

  // Ctrl/Cmd+K focuses the visible station search (bar on desktop, drawer
  // search when the mobile drawer is open); no-op when neither is shown.
  useEffect(() => {
    const onKey = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      const target = [...document.querySelectorAll('.nav-search-input')]
        .find((input) => input.getClientRects().length > 0);
      if (!target) return;
      event.preventDefault();
      target.focus();
      target.select?.();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const authButtons = (mobile = false) => (status === 'authenticated' ? (
    mobile ? null : <AccountChip user={user} />
  ) : (
    <>
      {/* Topbar carries only "Đăng nhập" — no register button (per request);
          account creation stays reachable from the auth modal's mode tabs. */}
      <button className={`btn btn-ghost ${mobile ? 'btn-block' : 'btn-sm'}`} type="button" onClick={() => { setDrawer(false); setReturnTo(null); openAuth({ mode: 'login' }); }}>
        Đăng nhập
      </button>
    </>
  ));

  return (
    <>
      <header className={`site-header${pastHero ? ' is-scrolled is-past-hero' : ''}`}>
        <div className="container nav-inner">
          <a className="brand" href="#top" aria-label="EVRide — về đầu trang">
            <span className="brand-mark"><Icon name="bolt" size={22} /></span>
            <span className="brand-text" translate="no">EVRide</span>
          </a>
          <nav className="nav-links" aria-label="Điều hướng chính">
            {links.map((link) => <a className="nav-link" href={link.href} key={link.href}>{link.label}</a>)}
            <Link className="nav-link" to="/map">Bản đồ trạm</Link>
          </nav>
          <NavSearch inputId={`${searchId}-bar`} value={navQuery} onChange={changeNavQuery} onSubmit={submitNavSearch} hint={searchHint} />
          <div className="nav-actions">
            <ThemeToggle />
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
      <div className={`mobile-drawer${pastHero ? ' is-past-hero' : ''} ${drawer ? 'is-open' : ''}`} id="mobile-nav" aria-hidden={!drawer} inert={drawer ? undefined : ''}>
        <NavSearch inputId={`${searchId}-drawer`} value={navQuery} onChange={changeNavQuery} onSubmit={submitNavSearch} hint={searchHint} />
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
