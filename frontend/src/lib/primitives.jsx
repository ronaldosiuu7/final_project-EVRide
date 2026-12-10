import React, { useEffect, useState } from 'react';
import { Icon } from './icons.jsx';
import { api } from './api.js';
import { useAsync } from './useAsync.js';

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

export function ToneBadge({ tone = 'success', children }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

// Below this charge a vehicle is presented as low-battery (strictly <).
export const LOW_BATTERY_PERCENT = 40;

export function isLowBattery(batteryPercent) {
  return Number(batteryPercent) < LOW_BATTERY_PERCENT;
}

// charge is clamped for the fill; the numeric reading still drives the low
// class, so callers that pre-clamp (walkthrough panel) pass that value.
export function BatteryMeter({ batteryPercent, label = batteryPercent }) {
  const lowBattery = isLowBattery(batteryPercent);
  return (
    <span className={`battery ${lowBattery ? 'low' : ''}`}>
      <Icon name="battery" size={16} />
      <span className="battery-track"><span className={`battery-fill ${lowBattery ? 'low' : ''}`} style={{ '--pct': `${Math.min(100, Math.max(0, Number(batteryPercent) || 0)) / 100}` }} /></span>
      <span className="battery-num">{label}%</span>
    </span>
  );
}

// Operating hours as shown on station surfaces: "HH:MM" slices, "24/7" when
// either bound is missing. The separator differs per surface, so it is a param.
export function formatStationOperatingHours(station, separator = '–') {
  if (!station?.opens_at || !station?.closes_at) return '24/7';
  return `${station.opens_at.slice(0, 5)}${separator}${station.closes_at.slice(0, 5)}`;
}

export function StationVehicleBadge({ station }) {
  const hasVehicles = station?.available_vehicle_count > 0;
  return <ToneBadge tone={hasVehicles ? 'success' : 'warning'}>{hasVehicles ? `Còn ${station.available_vehicle_count} xe` : 'Tạm hết xe'}</ToneBadge>;
}

export function StationSpacesBadge({ station, variant = 'card' }) {
  if (variant === 'detail') {
    const hasSpaces = station?.available_spaces > 0;
    return <ToneBadge tone={hasSpaces ? 'success' : 'warning'}>{hasSpaces ? `Có ${station.available_spaces} chỗ trả` : 'Đầy chỗ trả'}</ToneBadge>;
  }
  if (!(station?.available_spaces > 0)) return null;
  return <ToneBadge tone="accent">Có chỗ trả</ToneBadge>;
}

// FAQ source id from a source URL: last path segment, query/hash and any
// trailing slashes stripped, percent-decoded. Empty when there is no segment.
export function faqSourceIdFromUrl(url) {
  if (!url) return '';
  const clean = String(url).split('?')[0].split('#')[0].replace(/\/+$/, '');
  return decodeURIComponent(clean.split('/').pop() || '');
}

// One FAQ-source fetch (useAsync) for the landing FAQ panel and the support
// chat overlay; each caller keeps its own trigger and wrapper. Default
// rendering is the landing inline panel; renderContent lets a caller render
// the settled state in its own shell (return null while loading to keep the
// support overlay's appear-after-fetch behaviour).
export function FaqSourcePanel({ source, enabled = true, renderContent }) {
  const sourceId = faqSourceIdFromUrl(source?.url);
  const sourceQuery = useAsync(
    ({ signal }) => api.faqSource(sourceId, { signal }),
    [sourceId],
    { enabled: enabled && Boolean(sourceId) },
  );
  if (!sourceId) return null;
  if (renderContent) {
    return renderContent({
      loading: sourceQuery.loading, error: sourceQuery.error, data: sourceQuery.data, sourceId, enabled,
    });
  }
  if (!enabled) return null;
  if (sourceQuery.loading) return <p className="source-panel">Đang tải nguồn…</p>;
  if (sourceQuery.error) return <p className="source-panel">{sourceQuery.error?.message || 'Không tải được nguồn.'}</p>;
  if (sourceQuery.data != null) return <div className="source-panel">{String(sourceQuery.data || 'Nguồn không có nội dung.')}</div>;
  return null;
}
