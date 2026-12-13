import React from 'react';
import { formatMoney } from '../../lib/format.js';
import { BatteryMeter } from '../../lib/primitives.jsx';
import { labelForVehicleStatus } from '../../lib/statusVocabulary.js';

// The one station-context vehicle row. Landing drawer and public explorer
// used to re-implement fetch→select→battery→CTA per surface with drifting
// copy/disabled semantics; they now differ only by variant chrome.
// (The customer map sheet keeps its tab+preview selection model, and the
// landing showcase card stays a card — both consume BatteryMeter directly.)
export function VehicleRow({ vehicle, variant = 'drawer', onChoose }) {
  const available = vehicle.status === 'AVAILABLE';
  if (variant === 'explorer') {
    return (
      <div className="ev-vehicle">
        <div className="ev-vehicle-info">
          <strong>{vehicle.name}</strong>
          <span>
            <BatteryMeter batteryPercent={vehicle.battery_percent} /> · {labelForVehicleStatus(vehicle.status)}
          </span>
          <span>{formatMoney(vehicle.first_30_minutes_price)} / 30 phút</span>
        </div>
        <button type="button" disabled={!available} onClick={() => onChoose?.(vehicle)}>
          {available ? 'Chọn xe' : 'Không khả dụng'}
        </button>
      </div>
    );
  }
  return (
    <div className="drawer-vehicle">
      <div className="drawer-vehicle-info">
        <strong>{vehicle.name}</strong>
        <span>{vehicle.model} · <BatteryMeter batteryPercent={vehicle.battery_percent} /></span>
      </div>
      <button
        className="btn btn-teal btn-sm"
        type="button"
        disabled={!available}
        onClick={() => onChoose?.(vehicle)}
      >
        {available ? 'Giữ xe này' : 'Tạm không khả dụng'}
      </button>
    </div>
  );
}
