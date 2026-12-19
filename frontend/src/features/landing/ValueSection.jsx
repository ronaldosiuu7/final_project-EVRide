import React from 'react';
import { Icon } from '../../lib/icons.jsx';
import { LOW_BATTERY_PERCENT } from '../../lib/primitives.jsx';

const VALUES = [
  { icon: 'battery', title: 'Pin rõ trước khi giữ', text: `Xem % pin từng xe; dưới ${LOW_BATTERY_PERCENT}% được cảnh báo.` },
  { icon: 'receipt', title: 'Trả muộn theo phút', text: 'Chỉ tính thêm theo số phút phát sinh.' },
  { icon: 'route', title: 'Trả trạm khác', text: 'Trả tại bất kỳ trạm còn chỗ trống, không cần về trạm cũ.' },
];

export function ValueSection() {
  return (
    <section className="section values-section" id="values" aria-label="Lý do chọn thuê xe EVRide">
      <div className="container">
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
