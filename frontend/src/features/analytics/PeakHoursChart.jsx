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
        <div
          className="stacked-bars-row"
          style={{ gap: '8px', minHeight: '210px', padding: '20px 8px 8px' }}
        >
          {items.map((row) => {
            const hourLabel = String(row.hour).padStart(2, '0');
            const count = Number(row.rental_count || 0);
            const heightPct = maxCount > 0 ? Math.max(count > 0 ? 4 : 0, (count / maxCount) * 100) : 0;
            return (
              <div
                key={row.hour}
                className="stacked-bar-col"
                style={{ minWidth: '30px', flex: '1 0 30px' }}
              >
                <div className="stacked-bar-total">{count}</div>
                <div
                  className="stacked-bar-stack"
                  style={{ width: '24px', height: '150px' }}
                  aria-label={`Khung ${hourLabel}:00`}
                >
                  <div
                    tabIndex={0}
                    role="button"
                    aria-label={`Khung ${hourLabel}:00–${hourLabel}:59 có ${count} lượt thuê`}
                    className="stacked-segment"
                    style={{
                      height: `${Math.min(100, heightPct)}%`,
                      backgroundColor: count > 0 ? '#059669' : 'transparent',
                    }}
                    onMouseEnter={() => setHovered({ hourLabel, count })}
                    onFocus={() => setHovered({ hourLabel, count })}
                    onMouseLeave={() => setHovered(null)}
                  />
                </div>
                <div className="stacked-bar-label">{hourLabel}h</div>
              </div>
            );
          })}
        </div>
      </div>

      {hovered && (
        <div className="chart-tooltip" role="status">
          Khung giờ <strong>{hovered.hourLabel}:00 – {hovered.hourLabel}:59</strong>: <strong>{hovered.count}</strong> lượt bắt đầu thuê
        </div>
      )}
    </div>
  );
}
