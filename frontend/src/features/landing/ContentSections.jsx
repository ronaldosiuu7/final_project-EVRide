import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { formatMoney, newIdempotencyKey } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { EmptyState, ErrorState, SectionHeading, Skeleton } from './ui.jsx';
import { ExpandToggle, useExpandableList } from './expandable.jsx';

const STEPS = [
  { icon: 'userPlus', title: 'Đăng ký & đăng nhập', text: 'Tạo tài khoản ngay trên trang chủ, xác thực để sẵn sàng hành trình.' },
  { icon: 'search', title: 'Tìm trạm & chọn xe', text: 'Lọc trạm còn xe, kiểm tra dòng xe và pin, giữ xe trong 30 phút.' },
  { icon: 'bike', title: 'Nhận xe & khởi hành', text: 'Đến trạm, nhân viên bàn giao xe và bắt đầu tính giờ thuê.' },
  { icon: 'receipt', title: 'Trả xe & quyết toán', text: 'Trả xe tại trạm có chỗ, nhận báo giá minh bạch theo phút thực tế.' },
];

function sourceIdFrom(url) {
  if (!url) return '';
  const clean = String(url).split('?')[0].split('#')[0].replace(/\/+$/, '');
  return decodeURIComponent(clean.split('/').pop() || '');
}

export function HowSection() {
  return (
    <section className="section section-tint" aria-label="Hướng dẫn sử dụng">
      <div className="container">
        <SectionHeading
          id="how"
          title="Bốn bước để lên đường"
          description="Từ lúc tạo tài khoản đến khi trả xe — quy trình được thiết kế gọn, rõ và phù hợp với cách EVRide vận hành."
        />
        <div className="steps">
          {STEPS.map((step, index) => (
            <article className="step" key={step.title} data-reveal style={{ '--reveal-delay': `${index * 60}ms` }}>
              <div className="step-number">BƯỚC {index + 1}</div>
              <span className="step-icon"><Icon name={step.icon} size={25} /></span>
              <h3 className="step-title">{step.title}</h3>
              <p className="step-text">{step.text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export function PricingSection({ vehicles }) {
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
          title="Giá cước rõ ràng từng phút"
          description="EVRide niêm yết ba thành phần cước. Số liệu dưới đây được lấy trực tiếp từ dữ liệu công khai của xe trên hệ thống."
        />
        <div className="price-grid">
          {items.map((item, index) => (
            <article className={`price-card ${index === 1 ? 'is-featured' : ''}`} key={item.label} data-reveal style={{ '--reveal-delay': `${index * 60}ms` }}>
              <p className="price-label">{item.label}</p>
              <p className="price-value">{item.value || '—'}</p>
              <p className="price-note">{item.note}</p>
            </article>
          ))}
        </div>
        <p className="pricing-note"><Icon name="shield" size={17} /> Giao diện không tự tính tổng tiền. Khi trả xe, backend sẽ báo giá chính thức kèm khuyến mãi và cọc đã cấn trừ.</p>
      </div>
    </section>
  );
}

export function PromotionsSection() {
  const { status, openAuth } = useAuth();
  const [state, setState] = useState({ loading: false, data: [], error: null });
  const [reloadKey, setReloadKey] = useState(0);
  const [claimNotice, setClaimNotice] = useState(null);
  const [claiming, setClaiming] = useState(null);
  const claimKeys = useRef({});

  useEffect(() => {
    if (status !== 'authenticated') {
      claimKeys.current = {};
      setClaimNotice(null);
      setState({ loading: false, data: [], error: null });
      return undefined;
    }
    const controller = new AbortController();
    setState({ loading: true, data: [], error: null });
    api.promotions(undefined, { signal: controller.signal }).then(({ data }) => setState({ loading: false, data: data || [], error: null }))
      .catch((error) => { if (error?.name !== 'AbortError') setState({ loading: false, data: [], error }); });
    return () => controller.abort();
  }, [status, reloadKey]);

  const claim = async (promotion) => {
    if (claiming) return;
    setClaiming(promotion.id);
    setClaimNotice(null);
    // Reuse the same key when retrying an action whose result is unknown.
    if (!claimKeys.current[promotion.id]) claimKeys.current[promotion.id] = newIdempotencyKey();
    const idempotencyKey = claimKeys.current[promotion.id];
    try {
      await api.claimPromotion(promotion.id, idempotencyKey);
      delete claimKeys.current[promotion.id];
      setClaimNotice({ tone: 'success', text: `Đã lưu mã ${promotion.code} vào tài khoản của bạn.` });
      setReloadKey((value) => value + 1);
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
          title="Ưu đãi cho chuyến đi của bạn"
          description="Mã giảm giá được cập nhật theo từng giai đoạn. Đăng nhập để xem điều kiện và lưu mã vào tài khoản."
        />

        {status !== 'authenticated' ? (
          <div className="promo-intro" data-reveal>
            <span className="promo-intro-icon"><Icon name="gift" size={27} /></span>
            <div>
              <h3>Hành trình xanh, chi phí nhẹ hơn</h3>
              <p>Đăng nhập để xem và lưu các mã ưu đãi đang áp dụng cho khách hàng EVRide.</p>
              <button className="btn btn-primary" type="button" onClick={() => openAuth({ mode: 'login', context: { message: 'Đăng nhập để xem và lưu mã ưu đãi EVRide.', success: 'Đã đăng nhập. Các mã ưu đãi đang được tải.' } })}>
                Đăng nhập để xem ưu đãi <Icon name="arrowRight" size={17} />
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
              {state.error && <ErrorState error={state.error} onRetry={() => setReloadKey((value) => value + 1)} />}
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

export function FaqSection() {
  const [state, setState] = useState({ loading: true, data: [], error: null });
  const [openId, setOpenId] = useState(null);
  const [sources, setSources] = useState({});
  const sourceControllers = useRef({});
  const [reloadKey, setReloadKey] = useState(0);
  const faqList = useExpandableList(state.data, 'faq-list', 3);

  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true, data: [], error: null });
    api.faq({ signal: controller.signal }).then(({ data }) => setState({ loading: false, data: data || [], error: null }))
      .catch((error) => { if (error?.name !== 'AbortError') setState({ loading: false, data: [], error }); });
    return () => controller.abort();
  }, [reloadKey]);

  useEffect(() => () => Object.values(sourceControllers.current).forEach((controller) => controller.abort()), []);

  const toggleSource = async (source) => {
    const sourceId = sourceIdFrom(source.url);
    if (!sourceId) return;
    sourceControllers.current[sourceId]?.abort();
    if (sources[sourceId]) {
      setSources((current) => ({ ...current, [sourceId]: null }));
      return;
    }
    const controller = new AbortController();
    sourceControllers.current[sourceId] = controller;
    setSources((current) => ({ ...current, [sourceId]: { loading: true } }));
    try {
      const { data } = await api.faqSource(sourceId, { signal: controller.signal });
      setSources((current) => ({ ...current, [sourceId]: { text: String(data || 'Nguồn không có nội dung.') } }));
    } catch (error) {
      if (error?.name !== 'AbortError') {
        setSources((current) => ({ ...current, [sourceId]: { error: error?.message || 'Không tải được nguồn.' } }));
      }
    }
  };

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
          {state.error && <ErrorState error={state.error} onRetry={() => setReloadKey((value) => value + 1)} />}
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
                    {(item.sources || []).map((source, index) => {
                      const sourceId = sourceIdFrom(source.url);
                      const sourceState = sources[sourceId];
                      return (
                        <React.Fragment key={sourceId || `${item.id}-source-${index}`}>
                          <button className="faq-source" type="button" onClick={() => toggleSource(source)} aria-expanded={Boolean(sourceState)}>
                            <Icon name="external" size={15} /> {sourceState ? 'Ẩn nguồn' : `Xem nguồn: ${source.title}`}
                          </button>
                          {sourceState?.loading && <p className="source-panel">Đang tải nguồn…</p>}
                          {sourceState?.error && <p className="source-panel">{sourceState.error}</p>}
                          {sourceState?.text && <div className="source-panel">{sourceState.text}</div>}
                        </React.Fragment>
                      );
                    })}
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
          <p>Dịch vụ thuê xe máy điện theo trạm — di chuyển đô thị nhẹ nhàng, minh bạch và bền vững.</p>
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
        <span>© 2026 EVRide. Điện khóa cho mọi hành trình.</span>
        <span>Web app · Không có ứng dụng di động</span>
      </div>
    </footer>
  );
}
