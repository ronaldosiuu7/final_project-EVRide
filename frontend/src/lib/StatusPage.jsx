import React from 'react';
import { Link } from 'react-router-dom';
import { useAuth, isCustomer } from './auth.jsx';
import { Icon } from './icons.jsx';

/**
 * Standalone status presenter for /403 and *. Both former pages carried the
 * identical actions block (home link, plus the customer link when signed in
 * as a customer), so actions stay owned here — only code/title/text vary
 * per route, supplied by the caller.
 */
export default function StatusPage({ code, title, text }) {
  const { status, user } = useAuth();
  return (
    <div className="customer-app">
      <div className="customer-status-page">
        <span className="customer-status-code">{code}</span>
        <h1>{title}</h1>
        <p>{text}</p>
        <div className="customer-status-actions">
          <Link className="customer-primary-link" to="/"><Icon name="home" size={17} /> Về Landing Page</Link>
          {status === 'authenticated' && isCustomer(user) && (
            <Link className="customer-secondary-link" to="/app">Vào Tài khoản của tôi</Link>
          )}
        </div>
      </div>
    </div>
  );
}
