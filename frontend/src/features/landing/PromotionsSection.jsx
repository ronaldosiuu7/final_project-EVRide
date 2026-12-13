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

// This section stays mounted across logout -> login as another user, so
// the previous owner's codes must not render (claimable) while the new
// owner's fetch is loading or after it fails. Ownership is enforced by
// remounting the inner section per account (key), not by the data hook.
export function PromotionsSection() {
  const { status, user } = useAuth();
  const ownerId = status === 'authenticated' ? String(user?.id ?? 'anon') : 'anon';
  return <PromotionsSectionInner key={ownerId} />;
}

function PromotionsSectionInner() {
  const { status, user, openAuth } = useAuth();
  const [claimNotice, setClaimNotice] = useState(null);
  const [claiming, setClaiming] = useState(null);
  const promotionsQuery = useAsync(
    ({ signal }) => api.promotions(undefined, { signal }),
    [status],
    { enabled: status === 'authenticated' },
  );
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
            <AsyncSection
              query={promotionsQuery}
              onRetry={() => promotionsQuery.reload()}
              skeleton={<Skeleton count={3} />}
              empty={<EmptyState title="Chưa có ưu đãi khả dụng" text="Hiện không có mã nào đang hoạt động. Hãy quay lại sau." />}
            >
              {(promotions) => (
                <div className="promo-grid">
                  {promotions.map((promotion, index) => (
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
              )}
            </AsyncSection>
          </>
        )}
      </div>
    </section>
  );
}

