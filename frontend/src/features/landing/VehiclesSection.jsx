import React from 'react';
import { formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { photoForVehicle, VEHICLE_FALLBACK_PHOTO } from '../catalog/stationCatalog.js';
import { labelForVehicleStatus } from '../../lib/statusVocabulary.js';
import { BatteryMeter, EmptyState, ErrorState, isLowBattery, Photo, Skeleton, ToneBadge } from '../../lib/primitives.jsx';
import { SectionHeading } from './ui.jsx';
import { useVehicleGate } from '../../lib/vehicleGate.js';
import { cardPointerFx } from '../../lib/pointerFx.js';
import Marquee from './Marquee.jsx';

function VehicleCard({ vehicle, stationNames, onChoose, isClone = false }) {
  const lowBattery = isLowBattery(vehicle.battery_percent);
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
          <BatteryMeter batteryPercent={vehicle.battery_percent} />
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
          {!available && !isClone && (
            <span className="sr-only" id={`veh-reason-${vehicle.id}`}>
              Không giữ được xe này: {labelForVehicleStatus(vehicle.status)}{lowBattery ? ', pin thấp dưới mức cho thuê' : ''}.
            </span>
          )}
          <button
            className="btn btn-teal btn-sm"
            type="button"
            disabled={!available}
            aria-describedby={!available && !isClone ? `veh-reason-${vehicle.id}` : undefined}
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
  const chooseVehicle = useVehicleGate();
  const vehicles = Array.isArray(state.data) ? state.data : [];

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
          <Marquee
            items={vehicles}
            viewportClassName="vehicles-marquee"
            trackClassName="vehicles-marquee-track"
            groupClassName="vehicles-marquee-group"
            cardSelector=".vehicles-marquee-card"
            renderCard={(vehicle, isClone) => (
              <VehicleCard vehicle={vehicle} stationNames={stationNames} onChoose={chooseVehicle} isClone={isClone} />
            )}
          />
        )}
      </div>
    </section>
  );
}
