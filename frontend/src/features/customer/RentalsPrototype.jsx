import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../lib/icons.jsx';

/*
 * PROTOTYPE — throwaway, not production.
 * Question: "What should the rental start screen (no active rental) look like?"
 * Three structurally different variants of /app/rentals, switchable via ?variant=A|B|C.
 * Data fetching/auth stay in RentalsPage; only rendering swaps. Submit is a stub:
 * no variant calls the rental mutations. Dev-only: RentalsPage gates on import.meta.env.DEV.
 */

export const PROTOTYPE_VARIANTS = [
  { key: 'A', name: 'Station-first split' },
  { key: 'B', name: 'Vehicle-first rail' },
  { key: 'C', name: 'Stepper wizard' },
];

function vehicleById(vehicles, id) {
  return vehicles.find((vehicle) => String(vehicle.id) === String(id)) || null;
}

function stationById(stations, id) {
  return stations.find((station) => String(station.id) === String(id)) || null;
}

function PrototypeState({ variant, station, vehicle }) {
  return (
    <details className="rent-proto-state">
      <summary>Prototype state — variant {variant}</summary>
      <pre>{JSON.stringify({
        variant,
        stationId: station?.id ?? null,
        station: station?.name ?? null,
        vehicleId: vehicle?.id ?? null,
        vehicle: vehicle?.name ?? null,
        vehicleStatus: vehicle?.status ?? null,
        batteryPercent: vehicle?.battery_percent ?? null,
      }, null, 2)}</pre>
    </details>
  );
}

function StubResult({ station, vehicle, onReset }) {
  return (
    <div className="rent-proto-stub" role="status">
      <Icon name="checkCircle" size={18} />
      <span>
        <strong>Prototype stub — chưa giữ xe thật.</strong>{' '}
        Lượt giữ sẽ dùng trạm “{station?.name}” và xe “{vehicle?.name}” (30 phút) khi triển khai bản thật.
      </span>
      <button type="button" className="rent-proto-ghost" onClick={onReset}>Chọn lại</button>
    </div>
  );
}

function EligibilityNote() {
  return (
    <p className="rent-proto-note">
      <Icon name="shield" size={16} />
      <span>Giấy tờ đã xác minh và số dư ví sẽ được máy chủ kiểm tra ở bước giữ xe — prototype không tự kết luận đủ điều kiện.</span>
    </p>
  );
}

function useStubSelection({ stations, vehicles, stationId, targetVehicleId }) {
  const [submitted, setSubmitted] = useState(false);
  const station = stationById(stations, stationId);
  const vehicle = vehicleById(vehicles, targetVehicleId);
  const canSubmit = Boolean(station && vehicle && vehicle.status === 'AVAILABLE');
  useEffect(() => { setSubmitted(false); }, [stationId, targetVehicleId]);
  return { station, vehicle, canSubmit, submitted, setSubmitted };
}

export function VariantA(props) {
  const { stations, vehicles, stationId, targetVehicleId, vehicleId, onSelectStation, onSelectVehicle } = props;
  const { station, vehicle, canSubmit, submitted, setSubmitted } = useStubSelection(props);

  return (
    <section className="rent-proto rent-proto-a" aria-labelledby="rent-proto-a-title">
      <p className="rent-proto-badge">Prototype · Variant A — Station-first split</p>
      <h2 id="rent-proto-a-title">Chọn trạm trước, xe hiện ngay bên phải</h2>
      {vehicleId && <p className="rent-muted">Xe đã chọn từ trang chủ: <strong>{vehicleId}</strong></p>}
      <div className="rent-proto-a-grid">
        <div className="rent-proto-panel">
          <h3><Icon name="pin" size={16} /> Trạm nhận xe</h3>
          {stations.length === 0 && <p className="rent-muted">Chưa tải được trạm. <Link to="/app/map">Mở bản đồ trạm</Link></p>}
          <div className="rent-proto-station-list" role="group" aria-label="Trạm nhận xe">
            {stations.map((item) => (
              <button
                type="button"
                key={item.id}
                aria-pressed={String(stationId) === String(item.id)}
                className={String(stationId) === String(item.id) ? 'is-active' : ''}
                onClick={() => onSelectStation(item.id)}
              >
                <span><strong>{item.name}</strong><small>{item.address}</small></span>
                <span className="rent-proto-count">{item.available_vehicle_count ?? 0} xe</span>
              </button>
            ))}
          </div>
          <Link className="rent-secondary" to="/app/map"><Icon name="pin" size={16} /> Chọn xe trên bản đồ</Link>
        </div>

        <div className="rent-proto-panel">
          <h3><Icon name="bike" size={16} /> Xe tại trạm đã chọn</h3>
          {!stationId && <p className="rent-muted">Chọn một trạm ở cột trái để xem xe sẵn sàng.</p>}
          {stationId && vehicles.length === 0 && <p className="rent-muted">Trạm này chưa có xe trong danh sách vừa tải.</p>}
          <div className="rent-proto-vehicle-list" role="group" aria-label="Xe sẵn sàng">
            {vehicles.map((item) => (
              <button
                type="button"
                key={item.id}
                aria-pressed={String(targetVehicleId) === String(item.id)}
                className={String(targetVehicleId) === String(item.id) ? 'is-active' : ''}
                disabled={item.status !== 'AVAILABLE'}
                onClick={() => onSelectVehicle(item.id)}
              >
                <span><strong>{item.name}</strong><small>{item.status === 'AVAILABLE' ? 'Sẵn sàng thuê' : `Không sẵn sàng (${item.status})`}</small></span>
                <span className="rent-proto-battery"><Icon name="battery" size={16} /> {item.battery_percent}%</span>
              </button>
            ))}
          </div>
          <dl className="rent-proto-summary">
            <div><dt>Trạm</dt><dd>{station?.name || 'Chưa chọn'}</dd></div>
            <div><dt>Xe</dt><dd>{vehicle?.name || 'Chưa chọn'}</dd></div>
            <div><dt>Giữ xe</dt><dd>30 phút</dd></div>
          </dl>
          <EligibilityNote />
          {submitted && vehicle && station
            ? <StubResult station={station} vehicle={vehicle} onReset={() => setSubmitted(false)} />
            : (
              <button type="button" className="rent-primary rent-proto-cta" disabled={!canSubmit} onClick={() => setSubmitted(true)}>
                <Icon name="clock" size={16} /> Giữ xe 30 phút (prototype)
              </button>
            )}
        </div>
      </div>
      <PrototypeState variant="A" station={station} vehicle={vehicle} />
    </section>
  );
}

export function VariantB(props) {
  const { stations, vehicles, stationId, targetVehicleId, vehicleId, onSelectStation, onSelectVehicle } = props;
  const { station, vehicle, canSubmit, submitted, setSubmitted } = useStubSelection(props);

  return (
    <section className="rent-proto rent-proto-b" aria-labelledby="rent-proto-b-title">
      <p className="rent-proto-badge">Prototype · Variant B — Vehicle-first rail</p>
      <h2 id="rent-proto-b-title">Xe là nhân vật chính, trạm là bộ lọc</h2>
      {vehicleId && <p className="rent-muted">Xe đã chọn từ trang chủ: <strong>{vehicleId}</strong></p>}

      <h3 className="rent-proto-step-title">1 · Trạm nhận xe</h3>
      <div className="rent-proto-b-stations" role="group" aria-label="Trạm nhận xe">
        {stations.map((item) => (
          <button
            type="button"
            key={item.id}
            aria-pressed={String(stationId) === String(item.id)}
            className={String(stationId) === String(item.id) ? 'is-active' : ''}
            onClick={() => onSelectStation(item.id)}
          >
            <strong>{item.name}</strong><small>{item.available_vehicle_count ?? 0} xe</small>
          </button>
        ))}
      </div>
      {stations.length === 0 && <p className="rent-muted">Chưa tải được trạm. <Link to="/app/map">Mở bản đồ trạm</Link></p>}

      <h3 className="rent-proto-step-title">2 · Xe tại trạm</h3>
      {!stationId && <p className="rent-muted">Chọn trạm ở trên để tải danh sách xe.</p>}
      {stationId && vehicles.length === 0 && <p className="rent-muted">Chưa có xe nào được tải cho trạm này.</p>}
      <div className="rent-proto-b-vehicles" role="group" aria-label="Xe sẵn sàng">
        {vehicles.map((item) => (
          <button
            type="button"
            key={item.id}
            aria-pressed={String(targetVehicleId) === String(item.id)}
            className={String(targetVehicleId) === String(item.id) ? 'is-active' : ''}
            disabled={item.status !== 'AVAILABLE'}
            onClick={() => onSelectVehicle(item.id)}
          >
            <Icon name="bike" size={22} />
            <strong>{item.name}</strong>
            <small>{item.status === 'AVAILABLE' ? 'Sẵn sàng thuê' : `Không sẵn sàng (${item.status})`}</small>
            <meter min="0" max="100" value={Number(item.battery_percent) || 0} aria-label={`Pin ${item.battery_percent}%`} />
            <span><Icon name="battery" size={15} /> {item.battery_percent}% pin</span>
          </button>
        ))}
      </div>

      <div className="rent-proto-b-bar">
        <dl className="rent-proto-summary">
          <div><dt>Trạm</dt><dd>{station?.name || 'Chưa chọn'}</dd></div>
          <div><dt>Xe</dt><dd>{vehicle?.name || 'Chưa chọn'}</dd></div>
          <div><dt>Giữ xe</dt><dd>30 phút</dd></div>
        </dl>
        <EligibilityNote />
        {submitted && vehicle && station
          ? <StubResult station={station} vehicle={vehicle} onReset={() => setSubmitted(false)} />
          : (
            <button type="button" className="rent-primary rent-proto-cta" disabled={!canSubmit} onClick={() => setSubmitted(true)}>
              <Icon name="clock" size={16} /> Giữ xe 30 phút (prototype)
            </button>
          )}
      </div>
      <PrototypeState variant="B" station={station} vehicle={vehicle} />
    </section>
  );
}

export function VariantC(props) {
  const { stations, vehicles, stationId, targetVehicleId, vehicleId, onSelectStation, onSelectVehicle } = props;
  const { station, vehicle, canSubmit, submitted, setSubmitted } = useStubSelection(props);
  const [step, setStep] = useState(1);

  return (
    <section className="rent-proto rent-proto-c" aria-labelledby="rent-proto-c-title">
      <p className="rent-proto-badge">Prototype · Variant C — Stepper wizard</p>
      <h2 id="rent-proto-c-title">Ba bước ngắn, mỗi bước một quyết định</h2>
      {vehicleId && <p className="rent-muted">Xe đã chọn từ trang chủ sẽ được đánh dấu ở bước 2: <strong>{vehicleId}</strong></p>}
      <ol className="rent-proto-wizard-head" aria-label="Các bước giữ xe">
        {['Chọn trạm', 'Chọn xe', 'Xác nhận'].map((label, index) => (
          <li key={label} className={step === index + 1 ? 'is-active' : step > index + 1 ? 'is-done' : ''}>{label}</li>
        ))}
      </ol>

      {submitted && vehicle && station ? (
        <StubResult station={station} vehicle={vehicle} onReset={() => { setSubmitted(false); setStep(1); }} />
      ) : (
        <>
          {step === 1 && (
            <div className="rent-proto-panel">
              <h3><Icon name="pin" size={16} /> Trạm nhận xe</h3>
              {stations.length === 0 && <p className="rent-muted">Chưa tải được trạm. <Link to="/app/map">Mở bản đồ trạm</Link></p>}
              <div className="rent-proto-station-list" role="group" aria-label="Trạm nhận xe">
                {stations.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    aria-pressed={String(stationId) === String(item.id)}
                    className={String(stationId) === String(item.id) ? 'is-active' : ''}
                    onClick={() => { onSelectStation(item.id); setStep(2); }}
                  >
                    <span><strong>{item.name}</strong><small>{item.address}</small></span>
                    <span className="rent-proto-count">{item.available_vehicle_count ?? 0} xe</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="rent-proto-panel">
              <h3><Icon name="bike" size={16} /> Xe tại {station?.name || 'trạm đã chọn'}</h3>
              {vehicles.length === 0 && <p className="rent-muted">Chưa có xe nào được tải. Quay lại bước 1 để chọn trạm khác.</p>}
              <div className="rent-proto-vehicle-list" role="group" aria-label="Xe sẵn sàng">
                {vehicles.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    aria-pressed={String(targetVehicleId) === String(item.id)}
                    className={String(targetVehicleId) === String(item.id) ? 'is-active' : ''}
                    disabled={item.status !== 'AVAILABLE'}
                    onClick={() => onSelectVehicle(item.id)}
                  >
                    <span><strong>{item.name}</strong><small>{item.status === 'AVAILABLE' ? 'Sẵn sàng thuê' : `Không sẵn sàng (${item.status})`}</small></span>
                    <span className="rent-proto-battery"><Icon name="battery" size={16} /> {item.battery_percent}%</span>
                  </button>
                ))}
              </div>
              <div className="rent-proto-wizard-actions">
                <button type="button" className="rent-secondary" onClick={() => setStep(1)}>Quay lại chọn trạm</button>
                <button type="button" className="rent-primary" disabled={!vehicle || vehicle.status !== 'AVAILABLE'} onClick={() => setStep(3)}>
                  Xem xác nhận <Icon name="arrowRight" size={16} />
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="rent-proto-panel">
              <h3><Icon name="checkCircle" size={16} /> Xác nhận trước khi giữ xe</h3>
              <dl className="rent-proto-summary">
                <div><dt>Trạm nhận</dt><dd>{station?.name || 'Chưa chọn'}<small>{station?.address || ''}</small></dd></div>
                <div><dt>Xe</dt><dd>{vehicle?.name || 'Chưa chọn'}</dd></div>
                <div><dt>Pin</dt><dd>{vehicle ? `${vehicle.battery_percent}%` : '—'}</dd></div>
                <div><dt>Thời gian giữ</dt><dd>30 phút</dd></div>
              </dl>
              <EligibilityNote />
              <div className="rent-proto-wizard-actions">
                <button type="button" className="rent-secondary" onClick={() => setStep(2)}>Chọn lại xe</button>
                <button type="button" className="rent-primary" disabled={!canSubmit} onClick={() => setSubmitted(true)}>
                  <Icon name="clock" size={16} /> Giữ xe 30 phút (prototype)
                </button>
              </div>
            </div>
          )}
        </>
      )}
      <PrototypeState variant="C" station={station} vehicle={vehicle} />
    </section>
  );
}

export function PrototypeSwitcher({ current, onSelect }) {
  const index = Math.max(0, PROTOTYPE_VARIANTS.findIndex((variant) => variant.key === current));
  const cycle = (offset) => {
    const next = PROTOTYPE_VARIANTS[(index + offset + PROTOTYPE_VARIANTS.length) % PROTOTYPE_VARIANTS.length];
    onSelect(next.key);
  };

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key === 'ArrowRight') cycle(1);
      if (event.key === 'ArrowLeft') cycle(-1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const active = PROTOTYPE_VARIANTS[index];
  return (
    <div className="rent-proto-switcher" role="group" aria-label="Chuyển variant prototype">
      <button type="button" aria-label="Variant trước" onClick={() => cycle(-1)}>‹</button>
      <span>{active.key} ({active.name})</span>
      <button type="button" aria-label="Variant tiếp theo" onClick={() => cycle(1)}>›</button>
    </div>
  );
}
