import React from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../lib/icons.jsx';
import { photoForStation, STATION_FALLBACK_PHOTO } from '../catalog/stationCatalog.js';
import { EmptyState, ErrorState, Photo, Skeleton, ToneBadge } from '../../lib/primitives.jsx';
import { SectionHeading } from './ui.jsx';
import { cardPointerFx } from '../../lib/pointerFx.js';
import { useMarqueeEdgeFade } from './marqueeFade.js';

function StationCard({ station, onOpen, isClone = false }) {
  return (
    <article className="card stations-marquee-card" {...cardPointerFx}>
      <div className="card-media">
        <Photo src={photoForStation(station)} fallbackSrc={STATION_FALLBACK_PHOTO} alt="" />
        <div className="card-badges">
          <ToneBadge tone={station.available_vehicle_count > 0 ? 'success' : 'warning'}>
            {station.available_vehicle_count > 0 ? `Còn ${station.available_vehicle_count} xe` : 'Tạm hết xe'}
          </ToneBadge>
          {station.available_spaces > 0 && <ToneBadge tone="accent">Có chỗ trả</ToneBadge>}
        </div>
        <span className="card-overlay-text"><Icon name="pin" size={15} /> {station.address}</span>
      </div>
      <div className="card-body">
        <h3 className="card-title">{station.name}</h3>
        <div className="card-meta-row">
          <span><Icon name="bike" size={15} /> {station.capacity ?? '—'} chỗ</span>
          <span><Icon name="clock" size={15} /> {station.opens_at && station.closes_at ? `${station.opens_at.slice(0, 5)}–${station.closes_at.slice(0, 5)}` : '24/7'}</span>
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
  const marqueeRef = useMarqueeEdgeFade();
  const stations = Array.isArray(state.data) ? state.data : [];

  // Seamless loop: two identical halves ([...stations, ...stations]). Tiny
  // lists repeat so a single half still wider than the viewport — otherwise
  // the -50% loop would reveal blank space.
  const repeats = stations.length > 0 ? Math.max(1, Math.ceil(4 / stations.length)) : 0;
  const halfStations = Array.from({ length: repeats }, () => stations).flat();
  // Calm, roughly constant glide speed: longer lists get a longer cycle.
  const marqueeDuration = Math.min(90, Math.max(38, halfStations.length * 7));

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
          <div className="stations-marquee" ref={marqueeRef}>
            <div className="stations-marquee-track" style={{ '--marquee-duration': `${marqueeDuration}s` }}>
              {halfStations.length > 0 && (
                <div className="stations-marquee-group">
                  {halfStations.map((station, index) => (
                    <StationCard
                      key={`${station.id}-base-${index}`}
                      station={station}
                      onOpen={onOpen}
                    />
                  ))}
                </div>
              )}
              {halfStations.length > 0 && (
                <div className="stations-marquee-group" aria-hidden="true">
                  {halfStations.map((station, index) => (
                    <StationCard
                      key={`${station.id}-clone-${index}`}
                      station={station}
                      onOpen={onOpen}
                      isClone
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
