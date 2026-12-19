import React from 'react';
import { useAuth } from './auth.jsx';
import { Icon } from './icons.jsx';
import '../styles/overlay.css';

/**
 * Global notice surface — mounted once at the app seam beside AuthModal
 * (App.jsx), so every route renders it: landing, customer, admin, /map,
 * /403 and *. Auto-dismiss (6s) is owned by AuthProvider in auth.jsx.
 * ADR-0001: global notice rendering only — page-local notices stay in pages.
 */
export default function NoticeToast() {
  const { notice, clearNotice } = useAuth();

  if (!notice) return null;

  const tone = notice.tone || 'success';
  const iconName = tone === 'error' ? 'alert' : tone === 'info' ? 'info' : 'checkCircle';

  return (
    <div className={`toast toast--${tone}`} role={tone === 'error' ? 'alert' : 'status'} aria-live={tone === 'error' ? 'assertive' : 'polite'}>
      <span className="toast-icon"><Icon name={iconName} size={19} /></span>
      <span className="toast-text">{notice.text}</span>
      <button className="toast-close" type="button" onClick={clearNotice} aria-label="Đóng thông báo"><Icon name="close" size={17} /></button>
    </div>
  );
}
