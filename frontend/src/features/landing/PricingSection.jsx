import React from 'react';
import { formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { AsyncSection, EmptyState, Skeleton } from '../../lib/primitives.jsx';
import { SectionHeading } from './ui.jsx';

export function PricingSection({ query, onRetry }) {
  return (
    <section className="section pricing-section" aria-label="Bảng giá và chính sách cước">
      <div className="container">
        <SectionHeading
          id="pricing"
          title="Giá thuê gồm 3 khoản"
          description="Giá có thể khác nhau theo từng xe. Xem giá cụ thể trên thẻ xe trước khi giữ."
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
              { label: '30 phút đầu', value: range('first_30_minutes_price'), note: 'Theo từng xe.' },
              { label: 'Mỗi phút phát sinh', value: range('extra_minute_price'), note: 'Tính sau 30 phút đầu.' },
              { label: 'Tiền cọc giữ xe', value: range('deposit_amount'), note: 'Cấn trừ khi quyết toán, hoàn dư nếu có.' },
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
        <p className="pricing-note"><Icon name="shield" size={17} /> Không tự tính tổng tiền. Hệ thống chốt theo số phút thực tế khi trả xe.</p>
      </div>
    </section>
  );
}
