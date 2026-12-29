import React, { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon } from '../../lib/icons.jsx';
import { useAuth, isCustomer, isStaffOrManager } from '../../lib/auth.jsx';
import { ThemeToggle } from '../../lib/theme.jsx';
import { useModKeyFocus } from '../../lib/hooks.js';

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
// full-width inside the mobile drawer). Submitting hands the query up to
// LandingPage (prop state, no window event bus), then scrolls to the list.
function NavSearch({ inputId, inputRef, value, onChange, onSubmit, hint }) {
  const hintId = hint ? `${inputId}-hint` : undefined;
  return (
    <form className={`nav-search${hint ? ' has-hint' : ''}`} role="search" aria-label="Tìm trạm hoặc xe" onSubmit={onSubmit}>
      <Icon name="search" size={16} className="nav-search-icon" />
      <label className="sr-only" htmlFor={inputId}>Tìm theo trạm, địa chỉ, mã xe hoặc dòng xe</label>
      <input
        ref={inputRef}
        id={inputId}
        className="nav-search-input"
        type="search"
        value={value}
        onChange={onChange}
        placeholder="Tìm trạm, xe…"
        autoComplete="off"
        spellCheck="false"
        maxLength={50}
        aria-invalid={hint ? true : undefined}
        aria-describedby={hintId}
      />
      <button className="nav-search-submit" type="submit" aria-label="Tìm kiếm">
        <Icon name="arrowRight" size={16} />
      </button>
      {hint && <span className="nav-search-hint" id={hintId} role="status">{hint}</span>}
    </form>
  );
}

function AccountChip({ user }) {
  const navigate = useNavigate();
  const target = isCustomer(user) ? '/app' : isStaffOrManager(user) ? '/admin' : null;
  if (!target) {
    return <span className="nav-user"><Icon name="user" size={16} /><span>{shortName(user?.name)}</span></span>;
  }
  // Links activate on Enter natively; add Space (button-like) without losing href.
  const activateWithSpace = (event) => {
    if (event.key === ' ') {
      event.preventDefault();
      navigate(target);
    }
  };
  return (
    <Link className="nav-user" to={target} onKeyDown={activateWithSpace}>
      <Icon name="user" size={16} />
      <span>{shortName(user.name)}</span>
    </Link>
  );
}

export default function Navbar({ initialSearch = '', onSearch }) {
  const { status, user, openAuth, setReturnTo } = useAuth();
  const [pastHero, setPastHero] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [activeHref, setActiveHref] = useState('');
  const navRef = useRef(null);
  const [drawer, setDrawer] = useState(false);
  const [navQuery, setNavQuery] = useState(initialSearch);
  const [searchHint, setSearchHint] = useState('');
  const searchRefs = useRef([null, null]);
  const searchId = useId().replace(/:/g, '');

  const resetSearch = () => {
    setNavQuery('');
    setSearchHint('');
    onSearch?.('');
  };

  const changeNavQuery = (event) => {
    const nextValue = event.target.value;
    setNavQuery(nextValue);
    if (nextValue.trim()) setSearchHint('');
    else onSearch?.('');
  };

  const submitNavSearch = (event) => {
    event.preventDefault();
    const q = navQuery.trim();
    if (!q) {
      setSearchHint('Nhập tên trạm, địa chỉ hoặc xe.');
      return;
    }
    setSearchHint('');
    onSearch?.(q);
    setDrawer(false);
  };

  // Glass state follows the Hero sentinel (Hero bottom), not raw scroll
  // depth: transparent over the full-bleed image, opaque once the sentinel
  // passes the bar's lower edge (72px). One mechanism only — a scroll/resize
  // rAF measurement of the sentinel (an IntersectionObserver twin used to
  // race the same boolean and could stall in throttled previews).
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return undefined;
    const sentinel = document.querySelector('[data-hero-sentinel]');
    const nav = navRef.current;
    const sections = links.map(({ href }) => document.querySelector(href));
    let rafId = null;
    const update = () => {
      rafId = null;
      setScrolled(window.scrollY > 16);
      if (sentinel) setPastHero(sentinel.getBoundingClientRect().top < 72);
      else setPastHero(window.scrollY > window.innerHeight * 0.75);
      const marker = Math.max(120, window.innerHeight * 0.3);
      const index = sections.findLastIndex(section => section && section.getBoundingClientRect().top <= marker);
      const link = nav.children[index];
      setActiveHref(links[index]?.href ?? '');
      if (link) nav.style.setProperty('--link-center', `${link.offsetLeft + link.offsetWidth / 2}px`);
    };
    const schedule = () => {
      if (rafId === null) rafId = window.requestAnimationFrame(update);
    };
    update();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    resize?.observe(nav);
    resize?.observe(document.querySelector('.landing') ?? nav);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      resize?.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    if (!drawer || typeof document === 'undefined') return undefined;
    const onKey = (event) => { if (event.key === 'Escape') setDrawer(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawer]);

  // Ctrl/Cmd+K focuses the visible station search (bar, or drawer input
  // while the mobile drawer is open).
  useModKeyFocus(searchRefs);

  const loginButton = (
    <>
      {/* Topbar carries only "Đăng nhập" — no register button (per request);
          account creation stays reachable from the auth modal's mode tabs. */}
      <button className="btn btn-ghost btn-sm" type="button" onClick={() => { setDrawer(false); setReturnTo(null); openAuth({ mode: 'login' }); }}>
        Đăng nhập
      </button>
    </>
  );

  return (
    <>
      <header className={`site-header${(pastHero || scrolled) ? ' is-scrolled' : ''}${pastHero ? ' is-past-hero' : ''}`}>
        <div className="container nav-inner">
          <a className="brand" href="#top" aria-label="EVRide — về đầu trang" onClick={resetSearch}>
            <span className="brand-mark"><Icon name="bolt" size={22} /></span>
            <span className="brand-text" translate="no">EVRide</span>
          </a>
          <nav ref={navRef} className="nav-links" aria-label="Điều hướng chính">
            {links.map((link) => (
              <a
                className="nav-link"
                href={link.href}
                key={link.href}
                aria-current={activeHref === link.href ? 'location' : undefined}
                onClick={link.href === '#stations' ? undefined : resetSearch}
              >
                {link.label}
              </a>
            ))}
            <Link className="nav-link" to="/map">Bản đồ trạm</Link>
          </nav>
          <NavSearch inputId={`${searchId}-bar`} inputRef={(node) => { searchRefs.current[0] = node; }} value={navQuery} onChange={changeNavQuery} onSubmit={submitNavSearch} hint={searchHint} />
          <div className="nav-actions">
            <ThemeToggle />
            {status === 'authenticated' ? <AccountChip user={user} /> : loginButton}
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
        <NavSearch inputId={`${searchId}-drawer`} inputRef={(node) => { searchRefs.current[1] = node; }} value={navQuery} onChange={changeNavQuery} onSubmit={submitNavSearch} hint={searchHint} />
        <nav aria-label="Điều hướng di động">
          {links.map((link) => (
            <a
              className="nav-link"
              href={link.href}
              key={link.href}
                aria-current={activeHref === link.href ? 'location' : undefined}
              onClick={() => {
                if (link.href !== '#stations') resetSearch();
                setDrawer(false);
              }}
            >
              {link.label}
            </a>
          ))}
          <Link className="nav-link" to="/map" onClick={() => setDrawer(false)}>Bản đồ trạm</Link>
        </nav>
        {status !== 'authenticated' && <div className="mobile-drawer-actions">{loginButton}</div>}
      </div>
    </>
  );
}
