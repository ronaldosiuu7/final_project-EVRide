import React, { useEffect, useState } from 'react';
import { Icon } from './icons.jsx';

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

// Landing-section async boundary: one loading/error/empty/data grammar
// over a useAsync-shaped query ({loading, data, error, reload}). Callers
// pass the query result through UNWRAPPED (no `?? []` shims): data stays
// null until first load, so "loading with no settled data" is skeleton,
// settled-empty is `empty`, and a failed reload with retained data keeps
// the data under a stale-data alert (same policy as customer ListShell).
export function AsyncSection({ query, onRetry, isEmpty, empty, skeleton, children }) {
  const loading = Boolean(query?.loading);
  const data = query?.data ?? null;
  const settledEmpty = isEmpty ? isEmpty(data) : data == null || (Array.isArray(data) && data.length === 0);
  if (loading && settledEmpty) {
    return skeleton ?? <Skeleton count={3} />;
  }
  if (query?.error && settledEmpty) {
    return <ErrorState error={query.error} onRetry={onRetry ?? query.reload} />;
  }
  if (!loading && !query?.error && settledEmpty) {
    return empty ?? null;
  }
  return (
    <>
      {query?.error && (
        <div className="state-block" role="alert">
          <p className="state-text">Không tải được dữ liệu mới — đang hiển thị dữ liệu trước đó.</p>
          {(onRetry || query.reload) && (
            <button className="btn btn-ghost btn-sm" type="button" onClick={onRetry ?? query.reload}>Thử lại</button>
          )}
        </div>
      )}
      {children(data)}
    </>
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
