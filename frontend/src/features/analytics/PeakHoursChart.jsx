import React, { useState } from 'react';

export default function PeakHoursChart({ items = [] }) {
  const [hovered, setHovered] = useState(null);

  if (!items || items.length === 0) return null;

  const maxCount = Math.max(0, ...items.map((row) => Number(row.rental_count || 0)));

  return (
    <div className="chart-card">
      <div className="card-header">
        <h3>Phân bổ lượt thuê theo khung giờ (giờ VN)</h3>
        <span className="muted">Di chuột hoặc chọn vào cột để xem số lượt theo giờ</span>
      </div>

      <div className="stacked-chart-scroll">
        <div className="stacked-bars-row is-compact">
          {items.map((row) => {
            const hourLabel = String(row.hour).padStart(2, '0');
            const count = Number(row.rental_count || 0);
            const heightPct = maxCount > 0 ? Math.max(count > 0 ? 4 : 0, (count / maxCount) * 100) : 0;
            const isActive = hovered?.hourLabel === hourLabel;
            return (
              <div key={row.hour} className="stacked-bar-col is-compact">
                <div className="stacked-bar-total">{count}</div>
                <div className="stacked-bar-stack is-compact" aria-label={`Khung ${hourLabel}:00`}>
                  <div
                    tabIndex={0}
                    role="button"
                    aria-pressed={isActive}
                    aria-label={`Khung ${hourLabel}:00–${hourLabel}:59 có ${count} lượt thuê`}
                    className={`stacked-segment is-single ${count > 0 ? 'has-value' : 'is-empty'}${isActive ? ' is-active' : ''}`}
                    style={{ height: `${Math.min(100, heightPct)}%` }}
                    onMouseEnter={() => setHovered({ hourLabel, count })}
                    onFocus={() => setHovered({ hourLabel, count })}
                    onClick={() => setHovered({ hourLabel, count })}
                    onMouseLeave={() => setHovered(null)}
                    onBlur={() => setHovered(null)}
                  />
                </div>
                <div className="stacked-bar-label">{hourLabel}h</div>
              </div>
            );
          })}
        </div>
      </div>

      <div className={`chart-tooltip${hovered ? '' : ' is-idle'}`} role="status" aria-live="polite">
        {hovered ? (
          <>
            Khung giờ <strong>{hovered.hourLabel}:00 – {hovered.hourLabel}:59</strong>: <strong>{hovered.count}</strong> lượt bắt đầu thuê
          </>
        ) : (
          'Di chuột hoặc nhấn Tab vào cột để xem chi tiết từng khung giờ.'
        )}
      </div>
    </div>
  );
}
