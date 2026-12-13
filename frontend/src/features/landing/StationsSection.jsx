import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAsync } from '../../lib/useAsync.js';
import { Icon } from '../../lib/icons.jsx';
import { fetchStationPage, photoForStation, STATION_FALLBACK_PHOTO } from '../catalog/stationCatalog.js';
import { AsyncSection, EmptyState, formatStationOperatingHours, Photo, Skeleton, StationSpacesBadge, StationVehicleBadge } from '../../lib/primitives.jsx';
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

export default function StationsSection({ query, onOpen, onRetry, total }) {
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
        <AsyncSection
          query={query}
          onRetry={onRetry}
          skeleton={<Skeleton count={3} />}
          empty={<EmptyState title="Không tìm thấy trạm phù hợp" text="Thử bỏ bớt bộ lọc hoặc đổi từ khóa tìm kiếm." />}
        >
          {(stations) => (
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
        </AsyncSection>
      </div>
    </section>
  );
}

// Station finder + list: owns the query state (seeded from ?q= and driven
// by the navbar search through LandingPage prop state — no window event
// bus), its URL sync, and the paged station query. The old
// available/return URL booleans had no UI left that set them, so the
// plumbing (and the params) are deleted rather than kept as dead filters.
export function StationsExplorer({ onOpenStation, query: externalQuery = '' }) {
  const [q, setQ] = useState(() => new URLSearchParams(window.location.search).get('q') || '');

  useEffect(() => {
    if (externalQuery) setQ(externalQuery);
  }, [externalQuery]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    const search = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`);
  }, [q]);

  const stationsQuery = useAsync(
    ({ signal }) => fetchStationPage({ q, signal }),
    [q],
  );

  return (
    <StationsSection
      query={stationsQuery}
      total={stationsQuery.meta?.total}
      onOpen={onOpenStation}
      onRetry={() => stationsQuery.reload()}
    />
  );
}
