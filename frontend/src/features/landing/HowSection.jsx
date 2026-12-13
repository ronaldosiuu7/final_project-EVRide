import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { AsyncSection, BatteryMeter, EmptyState, ErrorState, LOW_BATTERY_PERCENT, Skeleton } from '../../lib/primitives.jsx';
import { FaqSourcePanel, faqSourceIdFromUrl } from '../../lib/faqSource.jsx';
import { RollingText, SectionHeading } from './ui.jsx';
import { deriveFareEstimate } from '../../lib/billing.js';

const WALK_STEPS = [
  { icon: 'pin', title: 'Chọn trạm & giữ xe 30 phút', text: 'Khóa chỗ miễn phí trước khi tới trạm.' },
  { icon: 'key', title: 'Quét mã mở khóa & di chuyển', text: 'Kiểm tra pin, nhận xe ngay trên ứng dụng.' },
  { icon: 'route', title: 'Trả xe tại trạm có chỗ trống', text: 'Chốt cước tự động theo phút, hoàn cọc minh bạch.' },
];

export function HowSection({ stations = [], vehicles = [], stationNames = {} } = {}) {
  const [activeStep, setActiveStep] = useState(0);
  const [showKyc, setShowKyc] = useState(true);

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

  const batteryBar = (
    <BatteryMeter batteryPercent={panelBattery} label={panelVehicle?.battery_percent ?? '—'} />
  );

  const panels = [
    <div className="walk-panel-body" key="step-1">
      <p className="walk-panel-label">Trạm gần bạn</p>
      <p className="walk-panel-title">{panelStation?.name || stationNames[panelVehicle?.current_station_id] || 'Trạm xe EVRide'}</p>
      <div className="walk-row-line">
        <span>{panelStation?.available_vehicle_count != null ? `Còn ${panelStation.available_vehicle_count} xe` : 'Xem số xe tại trạm'}</span>
        {batteryBar}
      </div>
      <div className="walk-row-line">
        <span>{panelVehicle ? `${panelVehicle.name} · ${panelVehicle.model || ''}` : 'Chọn xe tại trạm'}</span>
        <strong>{panelVehicle ? `${formatMoney(panelVehicle.first_30_minutes_price)}/30 phút` : '—'}</strong>
      </div>
      <span className="btn btn-teal walk-fake-btn" aria-hidden="true">Giữ xe 30 phút · Miễn phí</span>
    </div>,
    <div className="walk-panel-body" key="step-2">
      <div className="walk-qr" aria-hidden="true">
        {[1, 0, 1, 0, 1, 1, 0, 1, 1, 1, 0, 0, 0, 1, 0, 1].map((filled, index) => (
          <span key={index} className={filled ? 'is-filled' : ''} />
        ))}
        <span className="walk-qr-key"><Icon name="key" size={22} /></span>
      </div>
      <p className="walk-panel-title walk-center">Quét mã tại trạm để mở khóa</p>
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
      <p className="walk-panel-label">Mẫu quyết toán 60 phút</p>
      <dl className="walk-receipt">
        <div><dt>30 phút đầu</dt><dd>{panelFare ? formatMoney(panelFare.base) : '—'}</dd></div>
        <div><dt>Phát sinh {panelFare?.extraMinutes ?? 0} phút</dt><dd>{panelFare ? formatMoney(panelFare.extraCost) : '—'}</dd></div>
        <div className="walk-receipt-total"><dt>Tiền thuê</dt><dd>{panelFare ? formatMoney(panelFare.rentalTotal) : '—'}</dd></div>
        <div><dt>Cọc giữ xe (cấn trừ, hoàn dư)</dt><dd>{panelFare ? formatMoney(panelFare.deposit) : '—'}</dd></div>
      </dl>
      <p className="walk-panel-foot">Trả tại trạm còn chỗ trống. Hệ thống chốt theo số phút thực tế.</p>
    </div>,
  ];

  return (
    <section className="section section-tint" aria-label="Hướng dẫn thuê xe 3 bước">
      <div className="container">
        <SectionHeading
          id="how"
          title="Thuê xe trong 3 bước"
          description="Giữ xe tại trạm, mở khóa trên ứng dụng và trả tại bất kỳ trạm còn chỗ trống. Bấm vào từng bước để xem giao diện tương ứng."
        />
        <div className="walk-grid">
          <div className="walk-steps" role="group" aria-label="Các bước thuê xe">
            {WALK_STEPS.map((step, index) => (
              <button
                key={step.title}
                type="button"
                className={`walk-step ${index === activeStep ? 'is-active' : ''}`}
                aria-pressed={index === activeStep}
                onClick={() => setActiveStep(index)}
              >
                <span className="walk-step-icon"><Icon name={step.icon} size={22} /></span>
                <span className="walk-step-text">
                  <span className="walk-step-number">BƯỚC {index + 1}/3</span>
                  <span className="walk-step-title">{step.title}</span>
                  <span className="walk-step-desc">{step.text}</span>
                </span>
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

