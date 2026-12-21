import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Icon } from '../../lib/icons.jsx';
import { validateDateRange } from '../../utils/validation';
import Button from './Button';

const WEEKDAYS_VI = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

function pad2(num) {
  return String(num).padStart(2, '0');
}

function toIsoDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseIsoDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt;
}

function formatDisplayDate(iso) {
  const dt = parseIsoDate(iso);
  if (!dt) return '';
  return `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)}/${dt.getFullYear()}`;
}

function addDays(date, delta) {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + delta);
  return next;
}

function startOfToday() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function buildMonthGrid(year, monthIndex) {
  const firstDay = new Date(year, monthIndex, 1);
  // Convert Sunday=0..Saturday=6 into Monday=0..Sunday=6
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const prevMonthDays = new Date(year, monthIndex, 0).getDate();
  const cells = [];

  for (let i = startOffset - 1; i >= 0; i -= 1) {
    const dt = new Date(year, monthIndex - 1, prevMonthDays - i);
    cells.push({ iso: toIsoDate(dt), day: dt.getDate(), inMonth: false });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dt = new Date(year, monthIndex, d);
    cells.push({ iso: toIsoDate(dt), day: d, inMonth: true });
  }
  const trailing = (7 - (cells.length % 7)) % 7;
  for (let d = 1; d <= trailing; d += 1) {
    const dt = new Date(year, monthIndex + 1, d);
    cells.push({ iso: toIsoDate(dt), day: d, inMonth: false });
  }
  return cells;
}

function getPresets() {
  const today = startOfToday();
  const todayIso = toIsoDate(today);
  const last7 = toIsoDate(addDays(today, -6));
  const last30 = toIsoDate(addDays(today, -29));
  const monthStart = toIsoDate(new Date(today.getFullYear(), today.getMonth(), 1));
  return [
    { key: 'today', label: 'Hôm nay', from_date: todayIso, to_date: todayIso },
    { key: '7d', label: '7 ngày', from_date: last7, to_date: todayIso },
    { key: '30d', label: '30 ngày', from_date: last30, to_date: todayIso },
    { key: 'month', label: 'Tháng này', from_date: monthStart, to_date: todayIso },
  ];
}

/**
 * Bộ lọc khoảng ngày tiếng Việt đồng bộ tông màu EVRide cho Dashboard & Báo cáo.
 * Hỗ trợ chọn nhanh (Hôm nay / 7 ngày / 30 ngày / Tháng này / Toàn bộ) và lịch popover dd/mm/yyyy.
 */
export default function DateRangeFilter({ value, onChange, label }) {
  const triggerId = useId();
  const rootRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');

  const appliedFrom = value?.from_date || '';
  const appliedTo = value?.to_date || '';

  const [draft, setDraft] = useState({ from_date: appliedFrom, to_date: appliedTo });
  const [hoverIso, setHoverIso] = useState('');

  const initialCursor = parseIsoDate(appliedFrom) || startOfToday();
  const [viewYear, setViewYear] = useState(initialCursor.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialCursor.getMonth());

  useEffect(() => {
    setDraft({ from_date: appliedFrom, to_date: appliedTo });
  }, [appliedFrom, appliedTo]);

  useEffect(() => {
    if (!open) return undefined;
    const onOutside = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const presets = useMemo(() => getPresets(), []);
  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const todayIso = toIsoDate(startOfToday());

  const activePresetKey = useMemo(() => {
    if (!appliedFrom && !appliedTo) return 'all';
    const match = presets.find((p) => p.from_date === appliedFrom && p.to_date === appliedTo);
    return match ? match.key : '';
  }, [appliedFrom, appliedTo, presets]);

  const displaySummary = useMemo(() => {
    if (draft.from_date && draft.to_date) {
      if (draft.from_date === draft.to_date) return formatDisplayDate(draft.from_date);
      return `${formatDisplayDate(draft.from_date)} – ${formatDisplayDate(draft.to_date)}`;
    }
    if (draft.from_date) return `Từ ${formatDisplayDate(draft.from_date)} – Chọn ngày kết thúc`;
    return 'Toàn bộ thời gian';
  }, [draft.from_date, draft.to_date]);

  const shiftMonth = (delta) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const commitRange = (fromIso, toIso) => {
    const msg = validateDateRange(fromIso, toIso);
    if (msg) {
      setError(msg);
      return;
    }
    setError('');
    setDraft({ from_date: fromIso, to_date: toIso });
    onChange(fromIso && toIso ? { from_date: fromIso, to_date: toIso } : {});
    setOpen(false);
  };

  const handlePreset = (preset) => {
    const dt = parseIsoDate(preset.from_date);
    if (dt) {
      setViewYear(dt.getFullYear());
      setViewMonth(dt.getMonth());
    }
    commitRange(preset.from_date, preset.to_date);
  };

  const handleReset = () => {
    setError('');
    setHoverIso('');
    setDraft({ from_date: '', to_date: '' });
    onChange({});
    setOpen(false);
  };

  const handleDayClick = (iso) => {
    setError('');
    // If no start yet, or both start and end are already picked -> start a new range
    if (!draft.from_date || (draft.from_date && draft.to_date)) {
      setDraft({ from_date: iso, to_date: '' });
      return;
    }
    // Picking end date (auto-swap if clicked earlier than start)
    if (iso < draft.from_date) {
      setDraft({ from_date: iso, to_date: draft.from_date });
    } else {
      setDraft({ from_date: draft.from_date, to_date: iso });
    }
  };

  const previewStart = draft.from_date;
  const previewEnd = draft.to_date || (draft.from_date && hoverIso ? hoverIso : '');
  const rangeMin = previewStart && previewEnd ? (previewStart <= previewEnd ? previewStart : previewEnd) : '';
  const rangeMax = previewStart && previewEnd ? (previewStart <= previewEnd ? previewEnd : previewStart) : '';

  const handleApplyClick = () => {
    if (draft.from_date && !draft.to_date) {
      commitRange(draft.from_date, draft.from_date);
      return;
    }
    commitRange(draft.from_date, draft.to_date);
  };

  const handleToggle = () => {
    setOpen((prev) => {
      if (!prev) {
        const cursor = parseIsoDate(appliedFrom) || startOfToday();
        setViewYear(cursor.getFullYear());
        setViewMonth(cursor.getMonth());
        setDraft({ from_date: appliedFrom, to_date: appliedTo });
        setError('');
      }
      return !prev;
    });
  };

  return (
    <div className="date-range-bar" ref={rootRef}>
      <div className="date-range-head">
        {label && (
          <label htmlFor={triggerId} className="date-range-title">
            {label}
          </label>
        )}
        <div className="date-range-presets" role="group" aria-label="Chọn nhanh khoảng ngày">
          {presets.map((preset) => (
            <button
              key={preset.key}
              type="button"
              className={`date-preset-chip ${activePresetKey === preset.key ? 'active' : ''}`}
              onClick={() => handlePreset(preset)}
            >
              {preset.label}
            </button>
          ))}
          <button
            type="button"
            className={`date-preset-chip ${activePresetKey === 'all' ? 'active' : ''}`}
            onClick={handleReset}
          >
            Toàn bộ
          </button>
        </div>
      </div>

      <div className="date-range-controls">
        <div className="date-range-picker-anchor">
          <button
            id={triggerId}
            type="button"
            className={`date-range-trigger ${open ? 'is-open' : ''}`}
            aria-expanded={open}
            aria-haspopup="dialog"
            onClick={handleToggle}
          >
            <Icon name="calendar" size={16} />
            <span className="date-range-trigger-text">{displaySummary}</span>
            <Icon name="chevronDown" size={15} className="date-range-caret" />
          </button>

          {open && (
            <div className="date-range-popover" role="dialog" aria-label="Chọn khoảng ngày">
              <div className="date-cal-header">
                <button
                  type="button"
                  className="date-cal-nav"
                  aria-label="Tháng trước"
                  onClick={() => shiftMonth(-1)}
                >
                  <Icon name="chevronLeft" size={16} />
                </button>
                <strong className="date-cal-title">
                  Tháng {viewMonth + 1}, {viewYear}
                </strong>
                <button
                  type="button"
                  className="date-cal-nav"
                  aria-label="Tháng sau"
                  onClick={() => shiftMonth(1)}
                >
                  <Icon name="chevronRight" size={16} />
                </button>
              </div>

              <div className="date-cal-weekdays" aria-hidden="true">
                {WEEKDAYS_VI.map((day) => (
                  <span key={day}>{day}</span>
                ))}
              </div>

              <div className="date-cal-grid" onMouseLeave={() => setHoverIso('')}>
                {cells.map((cell) => {
                  const isStart = Boolean(draft.from_date && cell.iso === draft.from_date);
                  const isEnd = Boolean(draft.to_date && cell.iso === draft.to_date);
                  const inRange = Boolean(rangeMin && rangeMax && cell.iso >= rangeMin && cell.iso <= rangeMax);
                  const isToday = cell.iso === todayIso;
                  const cls = [
                    'date-cal-day',
                    !cell.inMonth ? 'is-outside' : '',
                    inRange ? 'is-in-range' : '',
                    isStart ? 'is-start' : '',
                    isEnd ? 'is-end' : '',
                    isToday ? 'is-today' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      className={cls}
                      onMouseEnter={() => {
                        if (draft.from_date && !draft.to_date) setHoverIso(cell.iso);
                      }}
                      onClick={() => handleDayClick(cell.iso)}
                      aria-label={formatDisplayDate(cell.iso)}
                    >
                      {cell.day}
                    </button>
                  );
                })}
              </div>

              <div className="date-cal-footer">
                <div className="date-cal-selection">
                  {draft.from_date ? formatDisplayDate(draft.from_date) : 'dd/mm/yyyy'}
                  {' → '}
                  {draft.to_date ? formatDisplayDate(draft.to_date) : 'dd/mm/yyyy'}
                </div>
                <div className="date-cal-actions">
                  <Button type="button" size="sm" variant="ghost" onClick={handleReset}>
                    Xóa lọc
                  </Button>
                  <Button type="button" size="sm" variant="primary" onClick={handleApplyClick}>
                    Áp dụng
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>

        {(appliedFrom || appliedTo) && (
          <Button type="button" size="sm" variant="ghost" onClick={handleReset}>
            <Icon name="close" size={14} />
            <span>Bỏ lọc ngày</span>
          </Button>
        )}
      </div>

      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
