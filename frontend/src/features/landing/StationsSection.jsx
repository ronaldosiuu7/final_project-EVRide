import React from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../lib/icons.jsx';
import { photoForStation } from './photos.js';
import { EmptyState, ErrorState, Photo, SectionHeading, Skeleton, StatusBadge } from './ui.jsx';
import { ExpandToggle, useExpandableList } from './expandable.jsx';

export default function StationsSection({ state, onOpen, onRetry, total }) {
  const list = useExpandableList(state.data, 'stations-grid');
  return (
    <section className="section" aria-label="Trạm xe gần bạn" ref={list.sectionRef}>
      <div className="container">
        <SectionHeading
          id="stations"
          title="Trạm xe gần bạn"
          description="Chọn điểm xuất phát hoặc điểm trả xe — thông tin sức chứa, giờ mở cửa và số xe sẵn sàng được cập nhật trực tiếp từ hệ thống."
          action={(
            <div className="section-actions-row">
              {total ? <span className="badge badge-neutral">{total} trạm tìm thấy</span> : null}
              <Link className="btn btn-outline btn-sm" to="/map"><Icon name="pin" size={16} /> Xem trên bản đồ tương tác</Link>
            </div>
          )}
        />
        <div className="grid-cards" id="stations-grid">
          {state.loading && <Skeleton count={3} />}
          {state.error && <ErrorState error={state.error} onRetry={onRetry} />}
          {!state.loading && !state.error && state.data.length === 0 && (
            <EmptyState title="Không tìm thấy trạm phù hợp" text="Thử bỏ bớt bộ lọc hoặc đổi từ khóa tìm kiếm." />
          )}
          {list.visibleItems.map((station, index) => (
            <article
              className={`card ${list.extraItemClass(index)}`}
              key={station.id}
              {...list.itemReveal(index)}
              style={list.itemStyle(index, { '--reveal-delay': `${Math.min(index, 6) * 55}ms` })}
            >
              <div className="card-media">
                <Photo src={photoForStation(station)} alt="" />
                <div className="card-badges">
                  <StatusBadge tone={station.available_vehicle_count > 0 ? 'success' : 'warning'}>
                    {station.available_vehicle_count > 0 ? `Còn ${station.available_vehicle_count} xe` : 'Tạm hết xe'}
                  </StatusBadge>
                  {station.available_spaces > 0 && <StatusBadge tone="accent">Có chỗ trả</StatusBadge>}
                </div>
                <span className="card-overlay-text"><Icon name="pin" size={15} /> {station.address}</span>
              </div>
              <div className="card-body">
                <h3 className="card-title">{station.name}</h3>
                <div className="card-meta-row">
                  <span><Icon name="bike" size={15} /> {station.capacity ?? '—'} chỗ</span>
                  <span><Icon name="clock" size={15} /> {station.opens_at && station.closes_at ? `${station.opens_at.slice(0, 5)}–${station.closes_at.slice(0, 5)}` : '24/7'}</span>
                </div>
                <div className="card-footer">
                  <span className="card-price"><strong>{station.rentable_vehicles ?? '—'} xe thuê được</strong><small>{station.available_spaces ?? '—'} chỗ trả trống</small></span>
                  <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen(station.id)}>
                    Xem chi tiết <Icon name="chevronRight" size={16} />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
        <ExpandToggle
          show={list.showMore}
          expanded={list.ariaExpanded}
          labelExpanded={list.expanded || list.isCollapsing}
          gridId={list.gridId}
          buttonRef={list.buttonRef}
          onClick={list.toggle}
        />
      </div>
    </section>
  );
}
