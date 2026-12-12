import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { BatteryMeter, EmptyState, ErrorState, FaqSourcePanel, LOW_BATTERY_PERCENT, Skeleton, faqSourceIdFromUrl } from '../../lib/primitives.jsx';
import { RollingText, SectionHeading } from './ui.jsx';
import { estimateFare } from '../catalog/vehiclePricing.js';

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
  const panelFare = panelVehicle ? estimateFare(panelVehicle, 60) : null;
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

const VALUES = [
  { icon: 'battery', title: 'Không lo sạc pin', text: `Phần trăm pin hiện trên từng xe trước khi giữ. Xe pin dưới ${LOW_BATTERY_PERCENT}% được đánh dấu cảnh báo rõ ràng.` },
  { icon: 'receipt', title: 'Minh bạch từng phút', text: 'Giá 30 phút đầu, giá mỗi phút thêm và tiền cọc ghi trên từng xe. Trả muộn, cước chỉ tính thêm theo số phút phát sinh.' },
  { icon: 'route', title: 'Trả xe linh hoạt', text: 'Trả tại bất kỳ trạm nào còn chỗ trống, không cần quay lại đúng trạm đã lấy xe.' },
];

export function ValueSection() {
  return (
    <section className="section values-section" id="values" aria-label="Lý do chọn thuê xe EVRide">
      <div className="container">
        <div className="values-pills" aria-hidden="true">
          <span className="values-pill is-1"><Icon name="battery" size={15} /> Pin xe hiển thị rõ</span>
          <span className="values-pill is-2"><Icon name="clock" size={15} /> Cước tính theo phút</span>
          <span className="values-pill is-3"><Icon name="pin" size={15} /> Trả mọi trạm còn trống</span>
        </div>
        <div className="values-grid">
          {VALUES.map((value, index) => (
            <article className="value-card" key={value.title} data-reveal style={{ '--reveal-delay': `${index * 60}ms` }}>
              <span className="value-icon"><Icon name={value.icon} size={24} /></span>
              <h3>{value.title}</h3>
              <p>{value.text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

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

export function PricingSection({ vehicles, loading = false, error = null, onRetry }) {
  const range = (key) => {
    const numbers = vehicles.map((vehicle) => Number(vehicle[key])).filter(Number.isFinite);
    if (!numbers.length) return null;
    const min = Math.min(...numbers);
    const max = Math.max(...numbers);
    return min === max ? formatMoney(String(min)) : `${formatMoney(String(min))} – ${formatMoney(String(max))}`;
  };
  const items = [
    { label: 'Giá 30 phút đầu', value: range('first_30_minutes_price'), note: 'Theo dữ liệu công khai của xe (mức thấp nhất – cao nhất nếu khác nhau).' },
    { label: 'Mỗi phút phát sinh', value: range('extra_minute_price'), note: 'Tính sau 30 phút đầu, theo phút thực tế.' },
    { label: 'Tiền cọc giữ xe', value: range('deposit_amount'), note: 'Được cấn trừ khi quyết toán, hoàn dư nếu có.' },
  ];
  return (
    <section className="section" aria-label="Bảng giá và chính sách cước">
      <div className="container">
        <SectionHeading
          id="pricing"
          title="Giá thuê gồm 3 khoản"
          description="Khoảng giá dưới đây lấy từ dữ liệu xe đang hiển thị ở danh sách phía trên. Giá chính xác của xe bạn chọn hiện trên thẻ xe đó."
        />
        {loading && <Skeleton count={3} />}
        {error && <ErrorState error={error} onRetry={onRetry} />}
        {!loading && !error && !vehicles.length && (
          <EmptyState title="Chưa có dữ liệu giá" text="Chưa tải được xe nào để tính khoảng giá. Vui lòng thử lại sau." />
        )}
        {!loading && !error && vehicles.length > 0 && (
          <div className="price-grid">
            {items.map((item, index) => (
              <article className={`price-card ${index === 1 ? 'is-featured' : ''}`} key={item.label} data-reveal style={{ '--reveal-delay': `${index * 60}ms` }}>
                <p className="price-label">{item.label}</p>
                <p className="price-value">{item.value || '—'}</p>
                <p className="price-note">{item.note}</p>
              </article>
            ))}
          </div>
        )}
        <p className="pricing-note"><Icon name="shield" size={17} /> Trang này không tự tính tổng tiền. Khi trả xe, hệ thống báo giá theo số phút thực tế, gồm khuyến mãi đã lưu và tiền cọc được cấn trừ.</p>
      </div>
    </section>
  );
}

export function PromotionsSection() {
  const { status, user, openAuth } = useAuth();
  const [claimNotice, setClaimNotice] = useState(null);
  const [claiming, setClaiming] = useState(null);
  // ownerKey: this section stays mounted across logout -> login as another
  // user, so the previous owner's codes must not render (claimable) while
  // the new owner's fetch is loading or after it fails.
  const promotionsQuery = useAsync(
    ({ signal }) => api.promotions(undefined, { signal }),
    [status],
    { enabled: status === 'authenticated', ownerKey: user?.id ?? null },
  );
  const state = {
    loading: promotionsQuery.loading,
    data: promotionsQuery.data ?? [],
    error: promotionsQuery.error,
  };

  useEffect(() => {
    if (status !== 'authenticated') setClaimNotice(null);
  }, [status]);

  const claim = async (promotion) => {
    if (claiming) return;
    setClaiming(promotion.id);
    setClaimNotice(null);
    try {
      await api.claimPromotion(promotion.id);
      setClaimNotice({ tone: 'success', text: `Đã lưu mã ${promotion.code} vào tài khoản của bạn.` });
      promotionsQuery.reload();
    } catch (error) {
      setClaimNotice({ tone: 'error', text: error?.message || 'Không thể lưu mã. Vui lòng thử lại.' });
    } finally {
      setClaiming(null);
    }
  };

  return (
    <section className="section section-tint" aria-label="Ưu đãi EVRide">
      <div className="container">
        <SectionHeading
          id="offers"
          title="Mã giảm giá lưu trong tài khoản"
          description="Mã chỉ hiện sau khi đăng nhập. Bấm Lưu mã để áp dụng ở lần thuê sau."
        />

        {status !== 'authenticated' ? (
          <div className="promo-intro" data-reveal>
            <span className="promo-intro-icon"><Icon name="gift" size={27} /></span>
            <div>
              <h3>Đăng nhập để xem và lưu mã giảm giá</h3>
              <p>Mã đang mở sẽ hiện ngay sau khi đăng nhập để bạn lưu và dùng ở lần thuê sau.</p>
              <button className="btn btn-primary" type="button" aria-label="Đăng nhập để xem ưu đãi" onClick={() => openAuth({ mode: 'login', context: { message: 'Đăng nhập để xem và lưu mã ưu đãi EVRide.', success: 'Đã đăng nhập. Các mã ưu đãi đang được tải.' } })}>
                <RollingText text="Đăng nhập để xem ưu đãi" /> <Icon name="arrowRight" size={17} className="cta-arrow" />
              </button>
            </div>
          </div>
        ) : (
          <>
            {claimNotice && (
              <div className={`form-alert ${claimNotice.tone === 'success' ? 'is-success' : ''}`} role={claimNotice.tone === 'error' ? 'alert' : 'status'} style={{ marginBottom: 18 }}>
                <Icon name="info" size={17} /> {claimNotice.text}
              </div>
            )}
            <div className="promo-grid">
              {state.loading && <Skeleton count={3} />}
              {state.error && <ErrorState error={state.error} onRetry={() => promotionsQuery.reload()} />}
              {!state.loading && !state.error && state.data.length === 0 && (
                <EmptyState title="Chưa có ưu đãi khả dụng" text="Hiện không có mã nào đang hoạt động. Hãy quay lại sau." />
              )}
              {state.data.map((promotion, index) => (
                <article className="promo-card" key={promotion.id} data-reveal style={{ '--reveal-delay': `${Math.min(index, 6) * 55}ms` }}>
                  <p className="promo-code" translate="no">{promotion.code}</p>
                  <p className="promo-desc">{promotion.description || 'Ưu đãi dành cho chuyến xe điện của bạn.'}</p>
                  <div className="promo-meta">
                    <span><Icon name="sparkles" size={14} /> {promotion.discount_type === 'PERCENTAGE' ? `${Number(promotion.discount_value)}%` : formatMoney(promotion.discount_value)}</span>
                    <span><Icon name="clock" size={14} /> Đến {promotion.end_date ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(promotion.end_date)) : '—'}</span>
                  </div>
                  <button className="btn btn-outline btn-sm" type="button" disabled={claiming === promotion.id} onClick={() => claim(promotion)}>
                    {claiming === promotion.id ? 'Đang lưu…' : 'Lưu mã'} <Icon name="gift" size={16} />
                  </button>
                </article>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

// Show-more list state, inlined from expandable.jsx: FaqSection is its only
// caller, so the former 14-key module interface had no second adapter to
// serve. Cards beyond the limit render only while expanded; during collapse
// they stay in the DOM for 270ms so they can fade out upward while the
// viewport scrolls smoothly back to the section head.
const FAQ_EXPAND_INITIAL_LIMIT = 6;
const FAQ_COLLAPSE_MS = 270;

function getFaqSectionScrollTop(sectionEl) {
  if (!sectionEl || typeof window === 'undefined') return 0;
  const headerHeight = document.querySelector('.site-header')?.offsetHeight || 76;
  const extraBreathingRoom = 20;
  return Math.max(0, sectionEl.getBoundingClientRect().top + window.scrollY - headerHeight - extraBreathingRoom);
}

function useFaqExpandableList(items, gridId, initialLimit = FAQ_EXPAND_INITIAL_LIMIT) {
  const list = Array.isArray(items) ? items : [];
  const [expanded, setExpanded] = useState(false);
  const [isCollapsing, setIsCollapsing] = useState(false);
  const sectionRef = useRef(null);
  const buttonRef = useRef(null);
  const timerRef = useRef(0);
  const rafRef = useRef(0);

  const clearPending = useCallback(() => {
    clearTimeout(timerRef.current);
    timerRef.current = 0;
    if (typeof cancelAnimationFrame === 'function' && rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
  }, []);

  const signature = useMemo(() => list.map((item) => item?.id).join('|'), [list]);

  // A new filter/search result starts collapsed and cancels any pending collapse.
  useEffect(() => {
    clearPending();
    setExpanded(false);
    setIsCollapsing(false);
  }, [signature, clearPending]);

  useEffect(() => clearPending, [clearPending]);

  const toggle = useCallback(() => {
    clearPending();
    if (!expanded) {
      setExpanded(true);
      setIsCollapsing(false);
      return;
    }
    const reduce = typeof window !== 'undefined'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      setExpanded(false);
      setIsCollapsing(false);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        window.scrollTo({ top: getFaqSectionScrollTop(sectionRef.current), behavior: 'auto' });
        buttonRef.current?.focus({ preventScroll: true });
      });
      return;
    }
    setIsCollapsing(true);
    const targetTop = getFaqSectionScrollTop(sectionRef.current);
    window.scrollTo({ top: targetTop, behavior: 'smooth' });
    timerRef.current = setTimeout(() => {
      timerRef.current = 0;
      setExpanded(false);
      setIsCollapsing(false);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        const finalTop = getFaqSectionScrollTop(sectionRef.current);
        if (Math.abs(window.scrollY - finalTop) > 24) {
          window.scrollTo({ top: finalTop, behavior: 'smooth' });
        }
        buttonRef.current?.focus({ preventScroll: true });
      });
    }, FAQ_COLLAPSE_MS);
  }, [expanded, clearPending]);

  const visibleItems = expanded ? list : list.slice(0, initialLimit);

  const extraItemClass = (index) => {
    if (index < initialLimit) return '';
    if (isCollapsing) return 'is-collapsing-item';
    if (expanded) return 'is-expanding-item';
    return '';
  };

  // Newly mounted cards skip data-reveal so their own stagger animation is not hidden.
  const itemReveal = (index) => (index < initialLimit ? { 'data-reveal': '' } : {});
  const itemStyle = (index, base) => {
    if (index < initialLimit) return base;
    if (isCollapsing) {
      const fromEnd = Math.max(0, list.length - 1 - index);
      return { ...base, '--collapse-stagger': Math.min(fromEnd, 5) };
    }
    if (expanded) {
      return { ...base, '--expand-stagger': Math.min(index - initialLimit, 8) };
    }
    return base;
  };

  return {
    sectionRef,
    buttonRef,
    gridId,
    visibleItems,
    expanded,
    isCollapsing,
    showMore: list.length > initialLimit,
    ariaExpanded: expanded && !isCollapsing,
    toggle,
    extraItemClass,
    itemReveal,
    itemStyle,
  };
}

function FaqExpandToggle({ show, expanded, labelExpanded = expanded, gridId, buttonRef, onClick }) {
  if (!show) return null;
  return (
    <div className="section-more-wrap">
      <button
        ref={buttonRef}
        className="btn btn-outline section-more-btn"
        type="button"
        aria-expanded={expanded}
        aria-controls={gridId}
        onClick={onClick}
      >
        {labelExpanded ? 'Thu gọn' : 'Xem thêm'}
        <Icon name="chevronDown" size={17} />
      </button>
    </div>
  );
}

function FaqSource({ source }) {
  const sourceId = faqSourceIdFromUrl(source.url);
  const [open, setOpen] = useState(false);
  if (!sourceId) return null;
  return (
    <>
      <button className="faq-source" type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <Icon name="external" size={15} /> {open ? 'Ẩn nguồn' : `Xem nguồn: ${source.title}`}
      </button>
      {open && <FaqSourcePanel source={source} enabled={open} />}
    </>
  );
}

function normalizeSearchText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function FaqSection() {
  const [openId, setOpenId] = useState(null);
  const [searchText, setSearchText] = useState('');
  const faqQuery = useAsync(({ signal }) => api.faq({ signal }), []);
  const state = {
    loading: faqQuery.loading,
    data: faqQuery.data ?? [],
    error: faqQuery.error,
  };
  const faqList = useFaqExpandableList(state.data, 'faq-list', 3);
  const normalizedQuery = normalizeSearchText(searchText.trim());
  const filteredItems = normalizedQuery
    ? state.data.filter((item) => normalizeSearchText(`${item.question} ${item.answer}`).includes(normalizedQuery))
    : null;
  const itemsToRender = filteredItems ?? faqList.visibleItems;

  return (
    <section className="section" aria-label="Câu hỏi thường gặp" ref={faqList.sectionRef}>
      <div className="container faq-layout">
        <div className="faq-aside" data-reveal>
          <SectionHeading id="faq" title="Câu hỏi thường gặp" description="Giải đáp nhanh về giữ xe, cước phí, pin và quy trình trả xe." />
          <label className="faq-search">
            <span className="faq-search-label">Tìm câu hỏi</span>
            <input
              className="faq-search-input"
              type="search"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              placeholder="Ví dụ: giữ xe, cọc, pin…"
              aria-label="Tìm câu hỏi thường gặp"
              maxLength={80}
            />
          </label>
          <a className="btn btn-outline" href="tel:19001234"><Icon name="phone" size={17} /> Gọi hotline hỗ trợ</a>
        </div>
        <div className="faq-column">
        <div className="faq-list" id="faq-list">
          {state.loading && <Skeleton count={4} />}
          {state.error && <ErrorState error={state.error} onRetry={() => faqQuery.reload()} />}
          {!state.loading && !state.error && state.data.length === 0 && <EmptyState title="Chưa có câu hỏi" text="Vui lòng quay lại sau." />}
          {filteredItems && filteredItems.length === 0 && <EmptyState title="Không tìm thấy câu hỏi phù hợp" text="Thử từ khóa khác, ví dụ: giữ xe, cọc, pin. Hoặc gọi hotline hỗ trợ." />}
          {itemsToRender.map((item, index) => {
            const expanded = openId === item.id;
            return (
              <div
                className={`faq-item ${faqList.extraItemClass(index)}`}
                key={item.id}
                {...faqList.itemReveal(index)}
                style={faqList.itemStyle(index, {})}
              >
                <button className="faq-question" type="button" aria-expanded={expanded} aria-controls={`faq-panel-${item.id}`} id={`faq-question-${item.id}`} onClick={() => setOpenId(expanded ? null : item.id)}>
                  <span>{item.question}</span>
                  <Icon name="chevronDown" size={19} />
                </button>
                <div className="faq-panel" id={`faq-panel-${item.id}`} role="region" aria-labelledby={`faq-question-${item.id}`} data-open={expanded}>
                  <div className="faq-panel-inner">
                    <p className="faq-answer">{item.answer}</p>
                    {(item.sources || []).map((source, index) => (
                      <FaqSource key={faqSourceIdFromUrl(source.url) || `${item.id}-source-${index}`} source={source} />
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <FaqExpandToggle
          show={!filteredItems && faqList.showMore}
          expanded={faqList.ariaExpanded}
          labelExpanded={faqList.expanded || faqList.isCollapsing}
          gridId={faqList.gridId}
          buttonRef={faqList.buttonRef}
          onClick={faqList.toggle}
        />
        </div>
      </div>
    </section>
  );
}


