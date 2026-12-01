import React from 'react';
import { Icon } from '../../lib/icons.jsx';
import { Photo } from './ui.jsx';

const HERO_IMAGE = '/images/hero-evride.jpg';

export default function Hero({ stationCount, vehicleCount }) {
  return (
    <section className="hero" id="top" aria-labelledby="hero-title">
      <div className="container hero-inner">
        <div className="hero-copy">
          <h1 className="hero-title" id="hero-title">
            <span className="hero-title-line">Di chuyển xanh,</span>
            <em className="hero-title-line">đi xa hơn.</em>
          </h1>
          <p className="hero-subtitle">Thuê xe máy điện theo trạm, chủ động lịch trình và tận hưởng từng km đường — không khói, không ồn, chỉ có cảm giác tự do.</p>
          <div className="hero-actions">
            <a className="btn btn-primary" href="#stations">Tìm trạm xe <Icon name="arrowRight" size={17} /></a>
            <a className="btn btn-outline" href="#vehicles">Khám phá dòng xe</a>
          </div>
          <p className="hero-note"><Icon name="shield" size={17} /> Giữ xe 30 phút · Thanh toán minh bạch theo phút thực tế</p>
        </div>
        <div className="hero-visual">
          <div className="hero-frame">
            <Photo className="hero-image" src={HERO_IMAGE} alt="Xe máy điện trên cung đường du lịch" priority />
          </div>
        </div>
      </div>
      <div className="container">
        <div className="stats-strip" aria-label="Số liệu hệ thống">
          <div className="stat-item">
            <span className="stat-icon"><Icon name="pin" size={23} /></span>
            <div><div className="stat-value">{stationCount ?? '—'}</div><div className="stat-label">Trạm xe trên hệ thống</div></div>
          </div>
          <div className="stat-item">
            <span className="stat-icon"><Icon name="bike" size={23} /></span>
            <div><div className="stat-value">{vehicleCount ?? '—'}</div><div className="stat-label">Xe sẵn sàng khởi hành</div></div>
          </div>
          <div className="stat-item">
            <span className="stat-icon"><Icon name="leaf" size={23} /></span>
            <div><div className="stat-value">0 g</div><div className="stat-label">Khí thải CO₂ trong chuyến đi</div></div>
          </div>
        </div>
      </div>
    </section>
  );
}
