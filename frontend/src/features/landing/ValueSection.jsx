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

