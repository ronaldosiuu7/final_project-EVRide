import React, { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { EmptyState, ErrorState, Skeleton } from '../../lib/primitives.jsx';
import { RollingText, SectionHeading } from './ui.jsx';
import { ExpandToggle, useExpandableList } from './expandable.jsx';

// Sample receipt maths for the walkthrough mock only. Real settlement is
// quoted by the server at return time (see customer RentalsPage).
function estimateFare(vehicle, minutes) {
  const money = (key) => {
    const num = Number(vehicle?.[key]);
    return Number.isFinite(num) ? num : 0;
  };
  const base = money('first_30_minutes_price');
  const extraMinutes = Math.max(0, Number(minutes || 0) - 30);
  const extraCost = extraMinutes * money('extra_minute_price');
  const rentalTotal = base + extraCost;
  return { base, extraMinutes, extraCost, rentalTotal, deposit: money('deposit_amount') };
}

const WALK_STEPS = [
  { icon: 'pin', title: 'Chọn trạm & giữ xe 30 phút', text: 'Khóa chỗ miễn phí trước khi tới trạm.' },
  { icon: 'key', title: 'Quét mã mở khóa & di chuyển', text: 'Kiểm tra pin, nhận xe ngay trên ứng dụng.' },
  { icon: 'route', title: 'Trả xe tại trạm có chỗ trống', text: 'Chốt cước tự động theo phút, hoàn cọc minh bạch.' },
];

function sourceIdFrom(url) {
  if (!url) return '';
  const clean = String(url).split('?')[0].split('#')[0].replace(/\/+$/, '');
  return decodeURIComponent(clean.split('/').pop() || '');
}

export function HowSection({ stations = [], vehicles = [], stationNames = {} } = {}) {
  const [activeStep, setActiveStep] = useState(0);

  const stationList = Array.isArray(stations) ? stations : [];
  const panelStation = stationList.find((station) => Number(station.available_vehicle_count) > 0) || stationList[0] || null;
  const availableVehicles = (Array.isArray(vehicles) ? vehicles : []).filter((vehicle) => vehicle.status === 'AVAILABLE');
  const panelVehicle = availableVehicles.find((vehicle) => vehicle.current_station_id === panelStation?.id)
    || availableVehicles[0]
    || null;
  const panelFare = panelVehicle ? estimateFare(panelVehicle, 60) : null;
  const panelBattery = Math.min(100, Math.max(0, Number(panelVehicle?.battery_percent) || 0));

  const batteryBar = (
    <span className={`battery ${panelBattery < 40 ? 'low' : ''}`}>
      <Icon name="battery" size={16} />
      <span className="battery-track">
        <span className={`battery-fill ${panelBattery < 40 ? 'low' : ''}`} style={{ '--pct': `${panelBattery / 100}` }} />
      </span>
      <span className="battery-num">{panelVehicle?.battery_percent ?? '—'}%</span>
    </span>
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
                  <span className="walk-step-number">BƯỚC {index + 1}</span>
                  <span className="walk-step-title">{step.title}</span>
                  <span className="walk-step-desc">{step.text}</span>
                  {index === 0 && (
                    <span className="walk-kyc">
                      Trước lần thuê đầu: đăng ký tài khoản và xác thực giấy tờ 2 bước trong hồ sơ.
                    </span>
                  )}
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
      </div>
    </section>
  );
}

const VALUES = [
  { icon: 'battery', title: 'Không lo sạc pin', text: 'Phần trăm pin hiện trên từng xe trước khi giữ. Xe pin dưới 40% được đánh dấu cảnh báo rõ ràng.' },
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

export function ClosingCta() {
  return (
    <section className="closing-cta" aria-label="Tìm trạm xe EVRide gần bạn">
      <div className="container closing-cta-inner">
        <h2>
          <span>Trạm xe phủ khắp phố.</span>
          <span>Hành trình do bạn chọn.</span>
        </h2>
        <a className="btn closing-cta-btn" href="#stations" aria-label="Tìm trạm xe">
          Tìm trạm xe <Icon name="arrowRight" size={17} />
        </a>
      </div>
    </section>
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
        <div className="price-grid">
          {items.map((item, index) => (
            <article className={`price-card ${index === 1 ? 'is-featured' : ''}`} key={item.label} data-reveal style={{ '--reveal-delay': `${index * 60}ms` }}>
              <p className="price-label">{item.label}</p>
              <p className="price-value">{item.value || '—'}</p>
              <p className="price-note">{item.note}</p>
            </article>
          ))}
        </div>
        <p className="pricing-note"><Icon name="shield" size={17} /> Trang này không tự tính tổng tiền. Khi trả xe, hệ thống báo giá theo số phút thực tế, gồm khuyến mãi đã lưu và tiền cọc được cấn trừ.</p>
      </div>
    </section>
  );
}

export function PromotionsSection() {
  const { status, openAuth } = useAuth();
  const [claimNotice, setClaimNotice] = useState(null);
  const [claiming, setClaiming] = useState(null);
  const promotionsQuery = useAsync(
    ({ signal }) => api.promotions(undefined, { signal }),
    [status],
    { enabled: status === 'authenticated' },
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
              <h3>Chưa đăng nhập nên chưa thấy mã</h3>
              <p>Đăng nhập để xem mã đang mở và lưu mã vào tài khoản.</p>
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

function FaqSource({ source }) {
  const sourceId = sourceIdFrom(source.url);
  const [open, setOpen] = useState(false);
  const sourceQuery = useAsync(
    ({ signal }) => api.faqSource(sourceId, { signal }),
    [sourceId],
    { enabled: open && Boolean(sourceId) },
  );
  if (!sourceId) return null;
  return (
    <>
      <button className="faq-source" type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <Icon name="external" size={15} /> {open ? 'Ẩn nguồn' : `Xem nguồn: ${source.title}`}
      </button>
      {open && sourceQuery.loading && <p className="source-panel">Đang tải nguồn…</p>}
      {open && sourceQuery.error && <p className="source-panel">{sourceQuery.error?.message || 'Không tải được nguồn.'}</p>}
      {open && !sourceQuery.loading && sourceQuery.data != null && (
        <div className="source-panel">{String(sourceQuery.data || 'Nguồn không có nội dung.')}</div>
      )}
    </>
  );
}

export function FaqSection() {
  const [openId, setOpenId] = useState(null);
  const faqQuery = useAsync(({ signal }) => api.faq({ signal }), []);
  const state = {
    loading: faqQuery.loading,
    data: faqQuery.data ?? [],
    error: faqQuery.error,
  };
  const faqList = useExpandableList(state.data, 'faq-list', 3);

  return (
    <section className="section" aria-label="Câu hỏi thường gặp" ref={faqList.sectionRef}>
      <div className="container faq-layout">
        <div className="faq-aside" data-reveal>
          <SectionHeading id="faq" title="Câu hỏi thường gặp" description="Giải đáp nhanh về giữ xe, cước phí, pin và quy trình trả xe." />
          <a className="btn btn-outline" href="tel:19001234"><Icon name="phone" size={17} /> Gọi hotline hỗ trợ</a>
        </div>
        <div className="faq-column">
        <div className="faq-list" id="faq-list">
          {state.loading && <Skeleton count={4} />}
          {state.error && <ErrorState error={state.error} onRetry={() => faqQuery.reload()} />}
          {!state.loading && !state.error && state.data.length === 0 && <EmptyState title="Chưa có câu hỏi" text="Vui lòng quay lại sau." />}
          {faqList.visibleItems.map((item, index) => {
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
                      <FaqSource key={sourceIdFrom(source.url) || `${item.id}-source-${index}`} source={source} />
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <ExpandToggle
          show={faqList.showMore}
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

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <div className="footer-brand">
          <a className="brand" href="#top" aria-label="EVRide — về đầu trang">
            <span className="brand-mark"><Icon name="bolt" size={22} /></span>
            <span className="brand-text" translate="no">EVRide</span>
          </a>
          <p>Thuê xe máy điện theo trạm tại Hà Nội. Lấy xe, trả xe và thanh toán đều xử lý trong web app.</p>
        </div>
        <div className="footer-col">
          <p className="footer-title">Khám phá</p>
          <ul>
            <li><a href="#stations">Trạm xe</a></li>
            <li><a href="#vehicles">Dòng xe điện</a></li>
            <li><a href="#pricing">Bảng giá</a></li>
            <li><a href="#offers">Ưu đãi</a></li>
          </ul>
        </div>
        <div className="footer-col">
          <p className="footer-title">Hỗ trợ</p>
          <ul>
            <li><a href="tel:19001234"><Icon name="phone" size={15} /> 1900 1234</a></li>
            <li><a href="mailto:hotro@evride.vn"><Icon name="mail" size={15} /> hotro@evride.vn</a></li>
            <li><span><Icon name="pin" size={15} /> Hà Nội, Việt Nam</span></li>
            <li><a href="#faq"><Icon name="help" size={15} /> Câu hỏi thường gặp</a></li>
          </ul>
        </div>
        <div className="footer-col">
          <p className="footer-title">Điều khoản</p>
          <ul>
            <li><details><summary>Điều khoản sử dụng</summary><p>Khách hàng cần tài khoản hợp lệ và đáp ứng điều kiện thuê. Việc giữ xe, bàn giao và quyết toán tuân theo quy định của EVRide tại từng trạm.</p></details></li>
            <li><details><summary>Chính sách bảo mật</summary><p>Thông tin cá nhân và giấy tờ chỉ được dùng để xác thực và phục vụ chuyến thuê; EVRide không lưu trữ token đăng nhập trên thiết bị.</p></details></li>
          </ul>
        </div>
      </div>
      <div className="container footer-legal">
        <span>© 2026 EVRide. Thuê xe máy điện theo trạm.</span>
        <span>Web app · Không có ứng dụng di động</span>
      </div>
    </footer>
  );
}
