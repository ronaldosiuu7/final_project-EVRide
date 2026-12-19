import React, { useEffect, useState } from 'react';
import { formatMoney } from '../../lib/format.js';
import { usePrefersReducedMotion } from '../../lib/hooks.js';
import { Icon } from '../../lib/icons.jsx';
import { BatteryMeter } from '../../lib/primitives.jsx';
import { SectionHeading } from './ui.jsx';
import { deriveFareEstimate } from '../../lib/billing.js';

const WALK_STEPS = [
  { icon: 'pin', title: 'Chọn trạm & giữ xe 30 phút', text: 'Khóa chỗ miễn phí trước khi tới trạm.' },
  { icon: 'key', title: 'Quét mã mở khóa & di chuyển', text: 'Kiểm tra pin, nhận xe ngay trên ứng dụng.' },
  { icon: 'route', title: 'Trả xe tại trạm có chỗ trống', text: 'Chốt cước tự động theo phút, hoàn cọc minh bạch.' },
];

export function HowSection({ stations = [], vehicles = [], stationNames = {} } = {}) {
  const [activeStep, setActiveStep] = useState(0);
  const [showKyc, setShowKyc] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    if (hovered || keyboardFocus || reducedMotion) return undefined;
    const timer = window.setTimeout(() => setActiveStep((activeStep + 1) % WALK_STEPS.length), 3000);
    return () => window.clearTimeout(timer);
  }, [activeStep, hovered, keyboardFocus, reducedMotion]);

  const stationList = Array.isArray(stations) ? stations : [];
  const panelStation = stationList.find((station) => Number(station.available_vehicle_count) > 0) || stationList[0] || null;
  const availableVehicles = (Array.isArray(vehicles) ? vehicles : []).filter((vehicle) => vehicle.status === 'AVAILABLE');
  const panelVehicle = availableVehicles.find((vehicle) => vehicle.current_station_id === panelStation?.id)
    || availableVehicles[0]
    || null;
  const panelFare = panelVehicle ? deriveFareEstimate({
    first30MinutesPrice: panelVehicle.first_30_minutes_price,
    extraMinutePrice: panelVehicle.extra_minute_price,
    depositAmount: panelVehicle.deposit_amount,
    minutes: 60,
  }) : null;
  const panelBattery = Math.min(100, Math.max(0, Number(panelVehicle?.battery_percent) || 0));
  const panelStationName = panelStation?.name || stationNames[panelVehicle?.current_station_id] || 'Trạm xe EVRide';
  const vehicleStationName = stationNames[panelVehicle?.current_station_id] || panelStationName;

  const batteryBar = (
    <BatteryMeter batteryPercent={panelBattery} label={panelVehicle?.battery_percent ?? '—'} />
  );

  const stationCard = (
    <div className="walk-mini-card">
      <div className="walk-mini-head">
        <span className="walk-mini-icon"><Icon name="pin" size={16} /></span>
        <span className="walk-mini-eyebrow">Trạm gần bạn</span>
      </div>
      <p className="walk-mini-title">{panelStationName}</p>
      <div className="walk-mini-meta">
        <span>{panelStation?.available_vehicle_count != null ? `Còn ${panelStation.available_vehicle_count} xe` : 'Xem số xe tại trạm'}</span>
        {panelStation?.available_spaces != null && <span>{panelStation.available_spaces} chỗ trả</span>}
      </div>
    </div>
  );

  const vehicleCard = (
    <div className="walk-mini-card">
      <div className="walk-mini-head">
        <span className="walk-mini-icon"><Icon name="bike" size={16} /></span>
        <span className="walk-mini-eyebrow">Xe tại trạm</span>
        {batteryBar}
      </div>
      <p className="walk-mini-title">{panelVehicle ? panelVehicle.name : 'Chọn xe tại trạm'}</p>
      <div className="walk-mini-meta">
        <span>{panelVehicle?.model || '—'}</span>
        <strong>{panelVehicle ? `${formatMoney(panelVehicle.first_30_minutes_price)}/30 phút` : '—'}</strong>
      </div>
    </div>
  );

  const panels = [
    <div className="walk-panel-body" key="step-1">
      <p className="walk-panel-label">Bước 1 · Giữ xe</p>
      {stationCard}
      {vehicleCard}
      <span className="btn btn-teal walk-fake-btn" aria-hidden="true">Giữ xe 30 phút · Miễn phí</span>
    </div>,
    <div className="walk-panel-body" key="step-2">
      <p className="walk-panel-label">Bước 2 · Mở khóa</p>
      <div className="walk-qr" aria-hidden="true">
        {[1, 0, 1, 0, 1, 1, 0, 1, 1, 1, 0, 0, 0, 1, 0, 1].map((filled, index) => (
          <span key={index} className={filled ? 'is-filled' : ''} />
        ))}
        <span className="walk-qr-key"><Icon name="key" size={22} /></span>
      </div>
      <p className="walk-panel-title walk-center">Quét mã tại trạm để mở khóa</p>
      <div className="walk-row-line">
        <span><Icon name="pin" size={16} /> {vehicleStationName}</span>
        <strong>{panelVehicle?.name || 'Xe của bạn'}</strong>
      </div>
      <div className="walk-row-line">
        <span>Pin xe</span>
        {batteryBar}
      </div>
      <div className="walk-row-line">
        <span><Icon name="checkCircle" size={16} /> Đã mở khóa</span>
        <strong>{panelVehicle?.name || 'Xe của bạn'}</strong>
      </div>
    </div>,
    <div className="walk-panel-body" key="step-3">
      <p className="walk-panel-label">Bước 3 · Quyết toán 60 phút</p>
      <div className="walk-mini-card">
        <div className="walk-mini-head">
          <span className="walk-mini-icon"><Icon name="route" size={16} /></span>
          <span className="walk-mini-eyebrow">Trả tại</span>
          {panelStation?.available_spaces != null && (
            <span className="walk-mini-badge">{panelStation.available_spaces} chỗ trống</span>
          )}
        </div>
        <p className="walk-mini-title">{panelStationName}</p>
      </div>
      <dl className="walk-receipt">
        <div><dt>30 phút đầu</dt><dd>{panelFare ? formatMoney(panelFare.base) : '—'}</dd></div>
        <div><dt>Phát sinh {panelFare?.extraMinutes ?? 0} phút</dt><dd>{panelFare ? formatMoney(panelFare.extraCost) : '—'}</dd></div>
        <div className="walk-receipt-total"><dt>Tiền thuê</dt><dd>{panelFare ? formatMoney(panelFare.rentalTotal) : '—'}</dd></div>
        <div><dt>Cọc giữ xe (cấn trừ, hoàn dư)</dt><dd>{panelFare ? formatMoney(panelFare.deposit) : '—'}</dd></div>
      </dl>
      <p className="walk-panel-foot">Trả tại trạm còn chỗ trống. Hệ thống chốt theo số phút thực tế.</p>
    </div>,
  ];

  const stepMini = (index) => {
    if (index === 0) {
      return (
        <>
          <span className="walk-step-mini-main">{panelStationName}</span>
          <span className="walk-step-mini-sub">
            {panelStation?.available_vehicle_count != null ? `Còn ${panelStation.available_vehicle_count} xe` : 'Xem tại trạm'}
          </span>
        </>
      );
    }
    if (index === 1) {
      return (
        <>
          <span className="walk-step-mini-main">{panelVehicle?.name || 'Xe của bạn'}</span>
          <span className="walk-step-mini-sub">
            {panelVehicle?.battery_percent != null ? `Pin ${panelVehicle.battery_percent}%` : 'Kiểm tra pin trên app'}
          </span>
        </>
      );
    }
    return (
      <>
        <span className="walk-step-mini-main">{panelFare ? formatMoney(panelFare.rentalTotal) : '—'}</span>
        <span className="walk-step-mini-sub">Mẫu 60 phút · {panelStationName}</span>
      </>
    );
  };

  return (
    <section className="section section-tint" aria-label="Hướng dẫn thuê xe 3 bước">
      <div className="container">
        <SectionHeading
          id="how"
          title="Thuê xe trong 3 bước"
          description={reducedMotion ? 'Chọn từng bước để xem cách thuê và trả xe.' : 'Hướng dẫn tự chuyển mỗi 3 giây. Bạn cũng có thể chọn từng bước.'}
        />
        <div className="walk-grid">
          <div
            className="walk-steps"
            role="group"
            aria-label="Các bước thuê xe"
            onPointerEnter={(event) => setHovered(event.pointerType === 'mouse')}
            onPointerLeave={() => setHovered(false)}
            onFocus={(event) => setKeyboardFocus(event.target.matches(':focus-visible'))}
            onBlur={() => setKeyboardFocus(false)}
          >
            {WALK_STEPS.map((step, index) => (
              <button
                key={step.title}
                type="button"
                className={`walk-step ${index === activeStep ? 'is-active' : ''}`}
                aria-pressed={index === activeStep}
                onClick={() => setActiveStep(index)}
              >
                <span className="walk-step-top">
                  <span className="walk-step-icon"><Icon name={step.icon} size={22} /></span>
                  <span className="walk-step-number">BƯỚC {index + 1}/3</span>
                </span>
                <span className="walk-step-text">
                  <span className="walk-step-title">{step.title}</span>
                  <span className="walk-step-desc">{step.text}</span>
                </span>
                <span className="walk-step-mini">{stepMini(index)}</span>
              </button>
            ))}
          </div>
          <div className="walk-preview">
            <div className="walk-frame">
              {panels.map((panel, index) => (
                <div
                  key={index}
                  className={`walk-panel ${index === activeStep ? 'is-active' : ''}`}
                  aria-hidden={index !== activeStep}
                >
                  {panel}
                </div>
              ))}
            </div>
          </div>
        </div>
        {showKyc ? (
          <div className="walk-kyc-note" role="note">
            <p>Trước lần thuê đầu: đăng ký tài khoản và xác thực giấy tờ 2 bước trong hồ sơ.</p>
            <button
              type="button"
              className="walk-kyc-close"
              aria-label="Ẩn ghi chú xác thực giấy tờ"
              onClick={() => setShowKyc(false)}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        ) : (
          <button type="button" className="walk-kyc-reread" onClick={() => setShowKyc(true)}>
            <Icon name="info" size={15} /> Đọc lại: xác thực giấy tờ 2 bước
          </button>
        )}
      </div>
    </section>
  );
}
