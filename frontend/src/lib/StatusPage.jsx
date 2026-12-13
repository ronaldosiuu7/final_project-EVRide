import React from 'react';
import { Link } from 'react-router-dom';
import { useSession, isCustomer, isStaffOrManager } from './auth.jsx';
import { Icon } from './icons.jsx';
import '../styles/status.css';

/**
 * Standalone status presenter for /403 and *. Both former pages carried the
 * identical actions block (home link, plus the surface link matching the
 * signed-in role), so actions stay owned here — only code/title/text vary
 * per route, supplied by the caller. Styled by status.css (not the
 * customer sheet) so error pages work on every route.
 */
export default function StatusPage({ code, title, text }) {
  const { status, user } = useSession();
  return (
    <div className="status-page">
      <div className="status-shell">
        <span className="status-code">{code}</span>
        <h1>{title}</h1>
        <p>{text}</p>
        <div className="status-actions">
          <Link className="status-link-primary" to="/"><Icon name="home" size={17} /> Về Landing Page</Link>
          {status === 'authenticated' && isCustomer(user) && (
            <Link className="status-link-secondary" to="/app">Vào Tài khoản của tôi</Link>
          )}
          {status === 'authenticated' && isStaffOrManager(user) && (
            <Link className="status-link-secondary" to="/admin">Vào khu vực quản trị</Link>
          )}
        </div>
      </div>
    </div>
  );
}
