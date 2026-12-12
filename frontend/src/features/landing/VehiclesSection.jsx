import React from 'react';
import { formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { photoForVehicle } from './photos.js';
import { EmptyState, ErrorState, Photo, SectionHeading, Skeleton, StatusBadge } from './ui.jsx';
import { useVehicleGate } from './gate.js';
import { ExpandToggle, useExpandableList } from './expandable.jsx';

const STATUS_LABELS = {
  AVAILABLE: 'Sẵn sàng',
  RESERVED: 'Đã giữ xe',
  IN_RENT: 'Đang thuê',
  RETURN_PENDING: 'Chờ trả xe',
  MAINTENANCE: 'Đang bảo trì',
  INCIDENT_PENDING: 'Sự cố chờ xử lý',
};

export default function VehiclesSection({ state, stationNames, onRetry }) {
  const chooseVehicle = useVehicleGate();
  const list = useExpandableList(state.data, 'vehicles-grid');

  return (
    <section className="section section-tint" aria-label="Dàn xe điện sẵn sàng" ref={list.sectionRef}>
      <div className="container">
        <SectionHeading
          id="vehicles"
          title="Dàn xe điện sẵn sàng"
          description="Mỗi xe đều được kiểm tra pin và trạng thái trước khi đưa vào danh sách. Chọn xe để bắt đầu hành trình của bạn."
        />
        <div className="grid-cards" id="vehicles-grid">
          {state.loading && <Skeleton count={3} />}
          {state.error && <ErrorState error={state.error} onRetry={onRetry} />}
          {!state.loading && !state.error && state.data.length === 0 && (
            <EmptyState title="Chưa có xe để hiển thị" text="Vui lòng quay lại sau hoặc chọn trạm xe khác." />
          )}
          {list.visibleItems.map((vehicle, index) => {
            const lowBattery = Number(vehicle.battery_percent) < 40;
            const available = vehicle.status === 'AVAILABLE';
            return (
              <article
                className={`card ${list.extraItemClass(index)}`}
                key={vehicle.id}
                {...list.itemReveal(index)}
                style={list.itemStyle(index, { '--reveal-delay': `${Math.min(index, 6) * 55}ms` })}
              >
                <div className="card-media">
                  <Photo src={photoForVehicle(vehicle)} alt="" />
                  <div className="card-badges">
                    <StatusBadge tone={available ? 'success' : 'warning'}>
                      {STATUS_LABELS[vehicle.status] || vehicle.status}
                    </StatusBadge>
                    <StatusBadge tone={lowBattery ? 'warning' : 'success'}>PIN {vehicle.battery_percent}%</StatusBadge>
                  </div>
                </div>
                <div className="card-body">
                  <h3 className="card-title">{vehicle.name}</h3>
                  <div className="card-meta-row">
                    <span className={`battery ${lowBattery ? 'low' : ''}`}>
                      <Icon name="battery" size={16} />
                      <span className="battery-track"><span className={`battery-fill ${lowBattery ? 'low' : ''}`} style={{ '--pct': `${Math.min(100, Math.max(0, Number(vehicle.battery_percent) || 0)) / 100}` }} /></span>
                      <span className="battery-num">{vehicle.battery_percent}%</span>
                    </span>
                    <span><Icon name="route" size={15} /> {vehicle.model}</span>
                  </div>
                  <div className="card-meta">
                    <Icon name="pin" size={16} />
                    <span>{stationNames[vehicle.current_station_id] || 'Đang cập nhật trạm'}</span>
                  </div>
                  <div className="card-footer">
                    <span className="card-price">
                      <strong>{formatMoney(vehicle.first_30_minutes_price)}</strong>
                      <small>30 phút đầu · +{formatMoney(vehicle.extra_minute_price)}/phút · cọc {formatMoney(vehicle.deposit_amount)}</small>
                    </span>
                    <button className="btn btn-teal btn-sm" type="button" disabled={!available} onClick={() => chooseVehicle(vehicle)}>
                      {available ? 'Chọn xe' : 'Tạm không khả dụng'} <Icon name={available ? 'arrowUpRight' : 'info'} size={16} />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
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
