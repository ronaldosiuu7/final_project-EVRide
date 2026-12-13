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

export function PricingSection({ query, onRetry }) {
  return (
    <section className="section" aria-label="Bảng giá và chính sách cước">
      <div className="container">
        <SectionHeading
          id="pricing"
          title="Giá thuê gồm 3 khoản"
          description="Khoảng giá dưới đây lấy từ dữ liệu xe đang hiển thị ở danh sách phía trên. Giá chính xác của xe bạn chọn hiện trên thẻ xe đó."
        />
        <AsyncSection
          query={query}
          onRetry={onRetry}
          skeleton={<Skeleton count={3} />}
          empty={<EmptyState title="Chưa có dữ liệu giá" text="Chưa tải được xe nào để tính khoảng giá. Vui lòng thử lại sau." />}
        >
          {(vehiclesData) => {
            const vehicles = vehiclesData ?? [];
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
              <div className="price-grid">
                {items.map((item, index) => (
                  <article className={`price-card ${index === 1 ? 'is-featured' : ''}`} key={item.label} data-reveal style={{ '--reveal-delay': `${index * 60}ms` }}>
                    <p className="price-label">{item.label}</p>
                    <p className="price-value">{item.value || '—'}</p>
                    <p className="price-note">{item.note}</p>
                  </article>
                ))}
              </div>
            );
          }}
        </AsyncSection>
        <p className="pricing-note"><Icon name="shield" size={17} /> Trang này không tự tính tổng tiền. Khi trả xe, hệ thống báo giá theo số phút thực tế, gồm khuyến mãi đã lưu và tiền cọc được cấn trừ.</p>
      </div>
    </section>
  );
}
