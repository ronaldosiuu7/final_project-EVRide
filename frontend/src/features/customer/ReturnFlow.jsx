import React, { useRef } from 'react';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import StationMap from '../map/StationMap.jsx';
import { formatDistance, toLatLng } from '../map/mapUtils.js';
import { buildQuoteBreakdown } from '../../lib/billing.js';
import { useReturnFlow } from './useReturnFlow.js';
import { Icon } from '../../lib/icons.jsx';
import { ConfirmShell } from './shared.jsx';
import { RETURN_CHECKLIST_STEPS } from './rentalLifecycle.js';

export function useRentalReturn({ rental, stations, nearestStations, elapsedClock, estimatedFare, onQuote }) {
  const flow = useReturnFlow({ rental, stations, nearestStations, onQuote });
  if (rental?.status !== 'IN_RENT') return {};
  return {
    controls: <ReturnControls flow={flow} nearestStations={nearestStations} elapsedClock={elapsedClock} estimatedFare={estimatedFare} />,
    picker: flow.selectedStation && <ReturnFlowView flow={flow} stations={stations} />,
  };
}

function ReturnControls({ flow, nearestStations, elapsedClock, estimatedFare }) {
  return (
    <>
      <div className="rent-controls">
        <button type="button" className="btn btn-outline" onClick={flow.openConfirm}>
          <Icon name="pin" size={16} /> Trả xe tại trạm
        </button>
      </div>
      <p className="rent-muted rent-controls-note">
        Lưu ý: ứng dụng chưa hỗ trợ khóa/còi xe từ xa — hãy khóa cổ xe bằng chìa khóa trên xe khi rời xe.
      </p>
      <div className="rent-checklist">
        <h3>Quy trình trả xe tại trạm</h3>
        <div className="rent-checklist-steps">
          {RETURN_CHECKLIST_STEPS.map((step, index) => (
            <label key={step} className="rent-checklist-step">
              <input type="checkbox" checked={flow.checklist[index]} onChange={() => flow.toggleChecklist(index)} />
              <span>{step}</span>
            </label>
          ))}
        </div>
        <p className="rent-muted">Hoàn tất 3 bước trước khi xác nhận trả xe tại trạm.</p>
      </div>
      <ConfirmShell
        open={flow.confirmOpen}
        onClose={flow.closeConfirm}
        label="Xác nhận trả xe tại trạm"
        title="Xác nhận trả xe tại trạm"
        className="rent-return-dialog"
        actions={(
          <>
            <button type="button" className="rent-secondary" onClick={flow.closeConfirm}>Để sau</button>
            <button
              type="button"
              className="rent-primary"
              disabled={!flow.canConfirmReturn}
              onClick={flow.confirmReturnStation}
            >
              Xác nhận trạm trả & xem báo giá
            </button>
          </>
        )}
      >
          <dl className="rent-return-summary">
            <div><dt>Thời gian chuyến đi</dt><dd>{elapsedClock ?? '—'}</dd></div>
            <div><dt>Tạm tính</dt><dd>{estimatedFare != null ? formatMoney(estimatedFare) : '—'}</dd></div>
            <div><dt>Trạm trả xe</dt><dd>{flow.confirmStation ? `${flow.confirmStation.name}${flow.confirmStation.address ? ` · ${flow.confirmStation.address}` : ''}` : 'Chưa có trạm còn chỗ'}</dd></div>
          </dl>
          <p className="rent-muted">
            Số cuối được chốt bằng báo giá trả xe từ máy chủ; nhân viên trạm sẽ tiếp nhận xe và quyết toán.
          </p>
          {nearestStations.length > 0 && (
            <div className="rent-return-stations" role="radiogroup" aria-label="Chọn trạm trả xe">
              {nearestStations.map(({ station, distanceMeters }) => (
                <label key={station.id} className="rent-return-station">
                  <input
                    type="radio"
                    name="return-station"
                    checked={String(flow.confirmStation?.id) === String(station.id)}
                    onChange={() => flow.selectConfirmStation(station.id)}
                  />
                  <span>
                    <strong>{station.name}</strong>
                    <small>{distanceMeters != null ? `Cách ${formatDistance(distanceMeters)} • ` : ''}Còn {station.available_spaces ?? 0} chỗ trống</small>
                  </span>
                </label>
              ))}
            </div>
          )}
          <p className="rent-muted">
            {flow.checklistDone
              ? 'Đã hoàn thành quy trình trả xe tại trạm.'
              : 'Hãy tick đủ 3 bước trong “Quy trình trả xe tại trạm” trước khi tiếp tục.'}
          </p>
      </ConfirmShell>
    </>
  );
}

function ReturnFlowView({ flow, stations }) {
  const listRef = useRef(null);
  const {
    selectedStation,
    pickStation,
    quote,
    quoteBusy,
    quoteError,
    askQuote,
  } = flow;

  const pick = (station) => {
    pickStation(station);
    const node = listRef.current?.querySelector(`[data-station="${station.id}"]`);
    node?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  return (
    <div className="rent-return">
      <h3>Chọn trạm trả xe</h3>
      <p className="rent-muted">Chọn bằng pin trên bản đồ hoặc trong danh sách — hai chiều đồng bộ.</p>
      <StationMap
        stations={stations}
        mode="return"
        selectedId={selectedStation?.id}
        onSelectStation={pick}
        focusPosition={selectedStation ? toLatLng(selectedStation) : null}
        height="340px"
      />
      <div className="rent-return-list ev-stagger" ref={listRef}>
        {stations.map((station) => (
          <button
            type="button"
            data-station={station.id}
            key={station.id}
            className={String(selectedStation?.id) === String(station.id) ? 'is-active' : ''}
            onClick={() => pick(station)}
          >
            <span><strong>{station.name}</strong><small>{station.address}</small></span>
            <span className="rent-slots">{station.available_spaces ?? 0} chỗ trả</span>
          </button>
        ))}
      </div>
      <button type="button" className="rent-primary" disabled={!selectedStation || quoteBusy} onClick={askQuote}>
        {quoteBusy ? 'Đang báo giá…' : 'Xem báo giá trả xe'}
      </button>
      {quoteError && <p className="rent-alert" role="alert">{quoteError}</p>}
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
