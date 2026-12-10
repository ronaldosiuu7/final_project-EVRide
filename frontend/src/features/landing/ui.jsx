import React, { useEffect, useState } from 'react';
import { Icon } from '../../lib/icons.jsx';

export function Photo({ src, fallbackSrc, alt = '', className = '', ratio, priority = false, children }) {
  const [failed, setFailed] = useState(false);
  const [useFallback, setUseFallback] = useState(false);

  useEffect(() => { setFailed(false); setUseFallback(false); }, [src, fallbackSrc]);

  const displaySrc = useFallback && fallbackSrc ? fallbackSrc : src;
  const handleError = () => {
    if (!useFallback && fallbackSrc && fallbackSrc !== src) setUseFallback(true);
    else setFailed(true);
  };

  return (
    <div className={`photo ${className}`} style={ratio ? { aspectRatio: ratio } : undefined}>
      {displaySrc && !failed && (
        <img
          src={displaySrc}
          alt={alt}
          width="1200"
          height="900"
          loading={priority ? 'eager' : 'lazy'}
          fetchpriority={priority ? 'high' : undefined}
          decoding="async"
          onError={handleError}
        />
      )}
      {children}
    </div>
  );
}

export function Skeleton({ count = 3, className = '' }) {
  return (
    <div className={`skeleton-grid ${className}`} aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <div className="skeleton-card" key={index}>
          <div className="skeleton-media shimmer" />
          <div className="skeleton-line shimmer" />
          <div className="skeleton-line short shimmer" />
        </div>
      ))}
    </div>
  );
}

export function ErrorState({ error, onRetry }) {
  return (
    <div className="state-block" role="alert">
      <span className="state-icon state-icon-error"><Icon name="alert" size={22} /></span>
      <p className="state-title">Không tải được dữ liệu</p>
      <p className="state-text">{error?.message || 'Vui lòng kiểm tra kết nối và thử lại.'}</p>
      {onRetry && <button className="btn btn-ghost btn-sm" type="button" onClick={onRetry}><Icon name="refresh" size={16} /> Thử lại</button>}
    </div>
  );
}

export function EmptyState({ title = 'Chưa có dữ liệu', text }) {
  return (
    <div className="state-block">
      <span className="state-icon"><Icon name="search" size={22} /></span>
      <p className="state-title">{title}</p>
      {text && <p className="state-text">{text}</p>}
    </div>
  );
}

export function StatusBadge({ tone = 'success', children }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

// Dual-layer rolling label for primary CTAs. Visual only (aria-hidden):
// the parent control must carry the real name via aria-label.
export function RollingText({ text }) {
  return (
    <span className="cta-roll" aria-hidden="true">
      <span className="cta-roll-track">
        <span className="cta-layer">{text}</span>
        <span className="cta-layer">{text}</span>
      </span>
    </span>
  );
}

export function SectionHeading({ id, title, description, action }) {
  return (
    <div className="section-heading" id={id}>
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {action && <div className="section-action">{action}</div>}
    </div>
  );
}
