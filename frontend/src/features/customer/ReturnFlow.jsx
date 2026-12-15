import React, { useEffect, useRef, useState } from 'react';
import { api, captureIdentity, isSameIdentity } from '../../lib/api.js';
import { useSubmit } from '../../lib/useSubmit.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import StationMap from '../map/StationMap.jsx';
import { toLatLng } from '../map/mapUtils.js';
import { buildQuoteBreakdown } from '../../lib/billing.js';

// Return-station picker + server quote. Stations are owned by the page
// (already fetched once for the nearest-station rail) and passed in —
// this component never refetches what the page already holds.
export default function ReturnFlow({ rental, onQuote, initialStationId = null, stations = [] }) {
  const [selected, setSelected] = useState(null);
  const [quote, setQuote] = useState(null);
  const listRef = useRef(null);
  const identityRef = useRef(captureIdentity());

  // Preselect the station confirmed in the return Alert Dialog, if any.
  useEffect(() => {
    if (selected || !initialStationId) return;
    const match = stations.find((station) => String(station.id) === String(initialStationId));
    if (match) setSelected(match);
  }, [initialStationId, selected, stations]);

  const pick = (station) => {
    setSelected(station);
    setQuote(null);
    const node = listRef.current?.querySelector(`[data-station="${station.id}"]`);
    node?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  const form = useSubmit(
    async () => {
      const res = await api.requestReturnQuote(rental.id, { return_station_id: String(selected.id) });
      if (!isSameIdentity(identityRef.current)) {
        throw Object.assign(new Error('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.'), { code: 'IDENTITY_CHANGED' });
      }
      return res;
    },
    {
      onSuccess: ({ data }) => {
        setQuote(data);
        onQuote?.(data);
      },
      messageForError: (error, fields) => (!isSameIdentity(identityRef.current)
        ? 'Phiên đăng nhập đã thay đổi. Vui lòng thử lại.'
        : error?.code === 'IDENTITY_CHANGED'
        ? error.message
        : Object.values(fields).join(' ') || error?.message || 'Không lấy được báo giá.'),
    },
  );
  const busy = form.busy;
  const displayMessage = form.formError || '';

  const askQuote = () => {
    if (!selected) return undefined;
    if (!isSameIdentity(identityRef.current)) { form.setFormError('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.'); return undefined; }
    return form.submit();
  };

  return (
    <div className="rent-return">
      <h3>Chọn trạm trả xe</h3>
      <p className="rent-muted">Chọn bằng pin trên bản đồ hoặc trong danh sách — hai chiều đồng bộ.</p>
      <StationMap
        stations={stations}
        mode="return"
        selectedId={selected?.id}
        onSelectStation={pick}
        focusPosition={selected ? toLatLng(selected) : null}
        height="340px"
      />
      <div className="rent-return-list ev-stagger" ref={listRef}>
        {stations.map((station) => (
          <button
            type="button"
            data-station={station.id}
            key={station.id}
            className={String(selected?.id) === String(station.id) ? 'is-active' : ''}
            onClick={() => pick(station)}
          >
            <span><strong>{station.name}</strong><small>{station.address}</small></span>
            <span className="rent-slots">{station.available_spaces ?? 0} chỗ trả</span>
          </button>
        ))}
      </div>
      <button type="button" className="rent-primary" disabled={!selected || busy} onClick={askQuote}>
        {busy ? 'Đang báo giá…' : 'Xem báo giá trả xe'}
      </button>
      {displayMessage && <p className="rent-alert" role="alert">{displayMessage}</p>}
      {quote && (
        <div className="rent-quote" role="status">
          <h3>Báo giá từ máy chủ</h3>
          {quote.quote_expires_at && <p className="rent-muted">Hiệu lực đến {formatDateTime(quote.quote_expires_at)}</p>}
          <dl>
            {buildQuoteBreakdown(quote).map((item) => (
              <div key={item.key} className={item.kind === 'total' ? 'rent-total' : undefined}>
                <dt>{item.label}{item.key === 'rental_fee' && quote.elapsed_seconds !== undefined ? ` (${Math.round(quote.elapsed_seconds / 60)} phút)` : ''}</dt>
                <dd>{formatMoney(item.amount)}</dd>
              </div>
            ))}
          </dl>
          <p className="rent-muted">Nhân viên STAFF/MANAGER sẽ tiếp nhận xe và quyết toán. Khách hàng không tự xác nhận trả xe theo hợp đồng API.</p>
        </div>
      )}
    </div>
  );
}
