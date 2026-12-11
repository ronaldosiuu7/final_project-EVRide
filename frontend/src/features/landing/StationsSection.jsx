import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAsync } from '../../lib/useAsync.js';
import { Icon } from '../../lib/icons.jsx';
import { fetchStationPage, photoForStation, STATION_FALLBACK_PHOTO } from '../catalog/stationCatalog.js';
import { EmptyState, ErrorState, formatStationOperatingHours, Photo, Skeleton, StationSpacesBadge, StationVehicleBadge } from '../../lib/primitives.jsx';
import { SectionHeading } from './ui.jsx';
import { cardPointerFx } from '../../lib/pointerFx.js';
import Marquee from './Marquee.jsx';

function StationCard({ station, onOpen, isClone = false }) {
  return (
    <article className="card stations-marquee-card" {...cardPointerFx}>
      <div className="card-media">
        <Photo src={photoForStation(station)} fallbackSrc={STATION_FALLBACK_PHOTO} alt="" />
        <div className="card-badges">
          <StationVehicleBadge station={station} />
          <StationSpacesBadge station={station} />
        </div>
        <span className="card-overlay-text"><Icon name="pin" size={15} /> {station.address}</span>
      </div>
      <div className="card-body">
        <h3 className="card-title">{station.name}</h3>
        <div className="card-meta-row">
          <span><Icon name="bike" size={15} /> {station.capacity ?? '—'} chỗ</span>
          <span><Icon name="clock" size={15} /> {formatStationOperatingHours(station)}</span>
          <span>{station.rentable_vehicles ?? '—'} xe thuê được</span>
        </div>
        <div className="card-footer">
          <span className="card-price"><small>{station.available_spaces ?? '—'} chỗ trống</small></span>
          <button
            className="btn btn-outline btn-sm"
            type="button"
            tabIndex={isClone ? -1 : undefined}
            onClick={() => onOpen(station.id)}
          >
            Xem chi tiết <Icon name="chevronRight" size={16} />
          </button>
        </div>
      </div>
    </article>
  );
}

export default function StationsSection({ state, onOpen, onRetry, total }) {
  const stations = Array.isArray(state.data) ? state.data : [];

  return (
    <section className="section stations-section" aria-label="Trạm xe gần bạn">
      <div className="container">
        <SectionHeading
          id="stations"
          title="Trạm xe gần bạn"
          description="Chọn điểm xuất phát hoặc điểm trả xe. Số xe thuê được và chỗ trả trống lấy theo thời điểm bạn mở trang."
          action={(
            <div className="section-actions-row">
              {total ? <span className="badge badge-neutral">{total} trạm tìm thấy</span> : null}
              <Link className="btn btn-outline btn-sm" to="/map"><Icon name="pin" size={16} /> Xem trên bản đồ tương tác</Link>
            </div>
          )}
        />
        {state.loading && <Skeleton count={3} />}
        {state.error && <ErrorState error={state.error} onRetry={onRetry} />}
        {!state.loading && !state.error && stations.length === 0 && (
          <EmptyState title="Không tìm thấy trạm phù hợp" text="Thử bỏ bớt bộ lọc hoặc đổi từ khóa tìm kiếm." />
        )}
        {!state.loading && !state.error && stations.length > 0 && (
          <Marquee
            items={stations}
            viewportClassName="stations-marquee"
            trackClassName="stations-marquee-track"
            groupClassName="stations-marquee-group"
            cardSelector=".stations-marquee-card"
            renderCard={(station, isClone) => (
              <StationCard station={station} onOpen={onOpen} isClone={isClone} />
            )}
          />
        )}
      </div>
    </section>
  );
}

function readFilters() {
  const params = new URLSearchParams(window.location.search);
  return {
    q: params.get('q') || '',
    hasAvailableVehicles: params.get('available') === '1',
    hasReturnSpace: params.get('return') === '1',
  };
}

// Self-contained station finder + list: owns the filter state, its URL
// sync, and the filtered station query. The page only wires station
// opening (drawer) through `onOpenStation`.
export function StationsExplorer({ onOpenStation }) {
  const [filters, setFilters] = useState(readFilters);
  const filterKey = JSON.stringify(filters);

  // Topbar search (Navbar) hands its query over through this event; the
  // below-hero finder card was removed, so the filter state lives here.
  useEffect(() => {
    const onExternalSearch = (event) => {
      const q = event.detail?.q ?? '';
      setFilters((prev) => (prev.q === q ? prev : { ...prev, q }));
    };
    window.addEventListener('evride:station-search', onExternalSearch);
    return () => window.removeEventListener('evride:station-search', onExternalSearch);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    if (filters.q) params.set('q', filters.q);
    if (filters.hasAvailableVehicles) params.set('available', '1');
    if (filters.hasReturnSpace) params.set('return', '1');
    const search = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`);
  }, [filterKey]);

  const stationsQuery = useAsync(
    ({ signal }) => fetchStationPage({
      q: filters.q,
      filter: filters,
      signal,
    }),
    [filterKey],
  );
  const stationsState = {
    loading: stationsQuery.loading,
    data: stationsQuery.data ?? [],
    meta: stationsQuery.meta ?? {},
    error: stationsQuery.error,
  };

  return (
    <>
      <StationsSection
        state={stationsState}
        total={stationsState.meta.total}
        onOpen={onOpenStation}
        onRetry={() => stationsQuery.reload()}
      />
    </>
  );
}
