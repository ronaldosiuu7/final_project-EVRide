import React from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../lib/icons.jsx';
import { photoForStation, STATION_FALLBACK_PHOTO } from '../catalog/stationCatalog.js';
import { formatStationOperatingHours, Photo, StationSpacesBadge, StationVehicleBadge } from '../../lib/primitives.jsx';
import { CatalogSection } from './ui.jsx';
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

export default function StationsSection({ query, onOpen, onRetry, total, search }) {
  return (
    <CatalogSection
      className="section stations-section" label="Trạm xe gần bạn"
      id="stations" title="Trạm xe gần bạn"
      description="Chọn điểm xuất phát hoặc điểm trả xe. Số xe thuê được và chỗ trả trống lấy theo thời điểm bạn mở trang."
      action={(
        <div className="section-actions-row">
          {total ? <span className="badge badge-neutral">{total} trạm tìm thấy</span> : null}
          <Link className="btn btn-outline btn-sm" to="/map"><Icon name="pin" size={16} /> Xem trên bản đồ tương tác</Link>
        </div>
      )}
      query={query} onRetry={onRetry}
      emptyTitle="Không tìm thấy trạm phù hợp" emptyText="Thử bỏ bớt bộ lọc hoặc đổi từ khóa tìm kiếm."
    >
      {(stations) => (
        <Marquee
          key={search}
          filtered={Boolean(search)}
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
    </CatalogSection>
  );
}
