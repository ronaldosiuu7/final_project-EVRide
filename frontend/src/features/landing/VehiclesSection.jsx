import React from 'react';
import { formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { labelForVehicleStatus, photoForVehicle, VEHICLE_FALLBACK_PHOTO } from '../catalog/stationCatalog.js';
import { EmptyState, ErrorState, Photo, Skeleton, ToneBadge } from '../../lib/primitives.jsx';
import { SectionHeading } from './ui.jsx';
import { useVehicleGate } from '../../lib/vehicleGate.js';
import { cardPointerFx } from '../../lib/pointerFx.js';
import { useMarqueeEdgeFade } from './marqueeFade.js';

function VehicleCard({ vehicle, stationNames, onChoose, isClone = false }) {
  const lowBattery = Number(vehicle.battery_percent) < 40;
  const available = vehicle.status === 'AVAILABLE';

  return (
    <article className="card vehicles-marquee-card" {...cardPointerFx}>
      <div className="card-media">
        <Photo src={photoForVehicle(vehicle)} fallbackSrc={VEHICLE_FALLBACK_PHOTO} alt="" />
        <div className="card-badges">
          <ToneBadge tone={available ? 'success' : 'warning'}>
            {labelForVehicleStatus(vehicle.status)}
          </ToneBadge>
          <ToneBadge tone={lowBattery ? 'warning' : 'success'}>PIN {vehicle.battery_percent}%</ToneBadge>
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
        <div className="card-meta card-subline">
          <span>+{formatMoney(vehicle.extra_minute_price)}/phút · Cọc {formatMoney(vehicle.deposit_amount)}</span>
        </div>
        <div className="card-footer">
          <span className="card-price">
            <strong>{formatMoney(vehicle.first_30_minutes_price)}</strong>
            <small>30 phút đầu</small>
          </span>
          <button
            className="btn btn-teal btn-sm"
            type="button"
            disabled={!available}
            tabIndex={isClone ? -1 : undefined}
            onClick={() => onChoose(vehicle)}
          >
            {available ? 'Giữ xe này' : 'Tạm không khả dụng'} <Icon name={available ? 'arrowUpRight' : 'info'} size={16} />
          </button>
        </div>
      </div>
    </article>
  );
}

export default function VehiclesSection({ state, stationNames, onRetry }) {
  const marqueeRef = useMarqueeEdgeFade();
  const chooseVehicle = useVehicleGate();
  const vehicles = Array.isArray(state.data) ? state.data : [];

  // Seamless loop: two identical halves ([...vehicles, ...vehicles]). Tiny
  // fleets repeat so a single half still wider than the viewport — otherwise
  // the -50% loop would reveal blank space.
  const repeats = vehicles.length > 0 ? Math.max(1, Math.ceil(4 / vehicles.length)) : 0;
  const halfVehicles = Array.from({ length: repeats }, () => vehicles).flat();
  // Calm, roughly constant glide speed: longer fleets get a longer cycle.
  const marqueeDuration = Math.min(90, Math.max(38, halfVehicles.length * 7));

  return (
    <section className="section section-tint vehicles-section" aria-label="Dàn xe điện sẵn sàng">
      <div className="container">
        <SectionHeading
          id="vehicles"
          title="Dàn xe điện sẵn sàng"
          description="Giá hiển thị gồm tiền thuê 30 phút đầu, giá mỗi phút thêm và tiền cọc của từng xe. Số phần trăm pin lấy theo dữ liệu xe hiện tại."
        />
        {state.loading && <Skeleton count={3} />}
        {state.error && <ErrorState error={state.error} onRetry={onRetry} />}
        {!state.loading && !state.error && vehicles.length === 0 && (
          <EmptyState title="Chưa có xe để hiển thị" text="Vui lòng quay lại sau hoặc chọn trạm xe khác." />
        )}
        {!state.loading && !state.error && vehicles.length > 0 && (
          <div className="vehicles-marquee" ref={marqueeRef}>
            <div className="vehicles-marquee-track" style={{ '--marquee-duration': `${marqueeDuration}s` }}>
              {halfVehicles.length > 0 && (
                <div className="vehicles-marquee-group">
                  {halfVehicles.map((vehicle, index) => (
                    <VehicleCard
                      key={`${vehicle.id}-base-${index}`}
                      vehicle={vehicle}
                      stationNames={stationNames}
                      onChoose={chooseVehicle}
                    />
                  ))}
                </div>
              )}
              {halfVehicles.length > 0 && (
                <div className="vehicles-marquee-group" aria-hidden="true">
                  {halfVehicles.map((vehicle, index) => (
                    <VehicleCard
                      key={`${vehicle.id}-clone-${index}`}
                      vehicle={vehicle}
                      stationNames={stationNames}
                      onChoose={chooseVehicle}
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
