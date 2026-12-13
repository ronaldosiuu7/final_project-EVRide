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

// Unified closing CTA + footer over one shared halftone backdrop
// (.landing-closing-shell). Interface: no props — it reads auth state via
// useAuth, like PromotionsSection above.
export function LandingClosingFooter() {
  const { status, openAuth } = useAuth();
  const authenticated = status === 'authenticated';
  return (
    <div className="landing-closing-shell">
      <div className="landing-closing-bg" aria-hidden="true" />
      <section className="landing-closing-cta" aria-label="Tìm trạm xe EVRide gần bạn">
        <div className="landing-closing-inner landing-closing-cta-inner">
          <h2>
            <span>Trạm xe phủ khắp phố.</span>
            <span>Hành trình do bạn chọn.</span>
          </h2>
          <Link className="btn landing-closing-btn" to="/map" aria-label="Tìm trạm xe">
            <RollingText text="Tìm trạm xe" /> <Icon name="arrowRight" size={17} className="cta-arrow" />
          </Link>
        </div>
      </section>
      <footer className="landing-closing-footer">
        <div className="landing-closing-inner landing-closing-grid">
          <div className="landing-closing-brand">
            <a className="brand" href="#top" aria-label="EVRide — về đầu trang">
              <span className="brand-mark"><Icon name="bolt" size={22} /></span>
              <span className="brand-text" translate="no">EVRide</span>
            </a>
            <p>Thuê xe máy điện tự động theo trạm tại Hà Nội.</p>
          </div>
          <nav className="landing-closing-col" aria-label="Khám phá">
            <p className="landing-closing-col-title">Khám phá</p>
            <ul>
              <li><Link to="/map">Bản đồ trạm</Link></li>
              <li><a href="#stations">Trạm xe</a></li>
              <li><a href="#vehicles">Dòng xe điện</a></li>
              <li><a href="#pricing">Bảng giá</a></li>
            </ul>
          </nav>
          <nav className="landing-closing-col" aria-label="Hướng dẫn">
            <p className="landing-closing-col-title">Hướng dẫn</p>
            <ul>
              <li><a href="#how">Cách thuê xe</a></li>
              <li><a href="#offers">Ưu đãi</a></li>
              <li><a href="#faq">Câu hỏi thường gặp</a></li>
            </ul>
          </nav>
          <div className="landing-closing-col">
            <p className="landing-closing-col-title">Tài khoản</p>
            <ul>
              {authenticated ? (
                <>
                  <li><Link to="/app">Tài khoản của tôi</Link></li>
                  <li><Link to="/app/history">Lịch sử thuê</Link></li>
                </>
              ) : (
                <>
                  <li><button type="button" onClick={() => openAuth({ mode: 'login' })}>Đăng nhập</button></li>
                  <li><button type="button" onClick={() => openAuth({ mode: 'register' })}>Đăng ký</button></li>
                </>
              )}
            </ul>
          </div>
          <div className="landing-closing-col">
            <p className="landing-closing-col-title">Hỗ trợ</p>
            <ul>
              <li><Link to="/app/support">Liên hệ hỗ trợ</Link></li>
              <li><a href="mailto:hotro@evride.vn">hotro@evride.vn</a></li>
              <li><a href="tel:19001234">1900 1234</a></li>
              <li><span>Hà Nội, Việt Nam</span></li>
            </ul>
          </div>
        </div>
        <div className="landing-closing-inner landing-closing-legal">
          <div className="landing-closing-legal-links">
            <details><summary>Điều khoản sử dụng</summary><p>Khách hàng cần tài khoản hợp lệ và đáp ứng điều kiện thuê. Việc giữ xe, bàn giao và quyết toán tuân theo quy định của EVRide tại từng trạm.</p></details>
            <details><summary>Chính sách bảo mật</summary><p>Thông tin cá nhân và giấy tờ chỉ được dùng để xác thực và phục vụ chuyến thuê; EVRide không lưu trữ token đăng nhập trên thiết bị.</p></details>
            <details><summary>Quy chế hoạt động</summary><p>EVRide vận hành theo trạm: nhận xe tại trạm có xe trống, trả xe tại trạm có chỗ trống, cước tính theo thời gian thuê.</p></details>
          </div>
          <span>© 2026 EVRide. Bảo lưu mọi quyền.</span>
        </div>
      </footer>
    </div>
  );
}

