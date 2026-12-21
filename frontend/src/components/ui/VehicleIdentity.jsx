import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { photoForVehicle, VEHICLE_FALLBACK_PHOTO } from '../../features/catalog/stationCatalog.js';
import { Icon } from '../../lib/icons.jsx';
import { formatVnd } from '../../utils/format';

export function VehicleThumb({ vehicle, size = 'sm', className = '' }) {
  const src = photoForVehicle(vehicle);
  return (
    <img
      src={src}
      alt={vehicle?.name || vehicle?.model || 'Xe máy điện'}
      className={`vehicle-thumb ${size === 'lg' ? 'vehicle-thumb-lg' : ''} ${className}`.trim()}
      loading="lazy"
      onError={(event) => {
        if (event.currentTarget.dataset.fallbackApplied) return;
        event.currentTarget.dataset.fallbackApplied = '1';
        event.currentTarget.src = VEHICLE_FALLBACK_PHOTO;
      }}
    />
  );
}

export function VehiclePreviewCard({ vehicle, subtitle, extra }) {
  if (!vehicle) return null;
  return (
    <div className="vehicle-preview-card">
      <VehicleThumb vehicle={vehicle} />
      <div className="vehicle-preview-meta">
        <strong>{vehicle.name}</strong>
        <span>
          {vehicle.model} · Mã #{vehicle.id}
          {subtitle ? ` · ${subtitle}` : ''}
        </span>
        {extra && <span>{extra}</span>}
      </div>
    </div>
  );
}

/**
 * Bộ chọn xe trực quan có tìm kiếm theo tên/dòng xe/mã + ảnh đại diện để khỏi phải nhớ ID số.
 */
export function VehiclePicker({
  label = 'Chọn xe máy điện',
  vehicles = [],
  value,
  onChange,
  disabled = false,
  required = false,
  error,
  hint,
  placeholder = 'Tìm tên xe, dòng xe hoặc mã xe...',
  showPrice = true,
}) {
  const inputId = useId();
  const rootRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const selectedVehicle = useMemo(
    () => (vehicles || []).find((v) => String(v.id) === String(value)) || null,
    [vehicles, value]
  );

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

  const filteredVehicles = useMemo(() => {
    const term = query.trim().toLowerCase();
    const list = vehicles || [];
    if (!term) return list.slice(0, 40);
    return list
      .filter((v) => `${v.id} ${v.name || ''} ${v.model || ''}`.toLowerCase().includes(term))
      .slice(0, 40);
  }, [vehicles, query]);

  const handleSelect = (vehicle) => {
    onChange(String(vehicle.id), vehicle);
    setQuery('');
    setOpen(false);
  };

  return (
    <div className={`form-field vehicle-picker ${error ? 'form-field-invalid' : ''}`} ref={rootRef}>
      {label && (
        <label htmlFor={inputId}>
          {label}
          {required && <span className="required-mark" aria-hidden="true"> *</span>}
        </label>
      )}

      {selectedVehicle && (
        <VehiclePreviewCard
          vehicle={selectedVehicle}
          subtitle={`Pin ${selectedVehicle.battery_percent}%`}
          extra={
            showPrice
              ? `Hiện hành: ${formatVnd(selectedVehicle.first_30_minutes_price)} / 30p · +${formatVnd(selectedVehicle.extra_minute_price)}/p · Cọc ${formatVnd(selectedVehicle.deposit_amount)}`
              : undefined
          }
        />
      )}

      {!disabled && (
        <div style={{ position: 'relative' }}>
          <input
            id={inputId}
            type="search"
            autoComplete="off"
            placeholder={selectedVehicle ? 'Tìm để đổi sang xe khác...' : placeholder}
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(event) => {
              setQuery(event.target.value);
              setOpen(true);
            }}
          />
          {open && (
            <div className="vehicle-picker-dropdown" role="listbox" aria-label="Danh sách xe máy điện">
              {filteredVehicles.length === 0 ? (
                <div className="muted" style={{ padding: '10px 12px' }}>
                  Không tìm thấy xe khớp &ldquo;{query.trim()}&rdquo;.
                </div>
              ) : (
                filteredVehicles.map((vehicle) => {
                  const isSelected = String(vehicle.id) === String(value);
                  return (
                    <button
                      key={vehicle.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`vehicle-picker-option ${isSelected ? 'is-selected' : ''}`}
                      onClick={() => handleSelect(vehicle)}
                    >
                      <VehicleThumb vehicle={vehicle} />
                      <span className="vehicle-picker-option-copy">
                        <strong>{vehicle.name}</strong>
                        <span>
                          {vehicle.model} · #{vehicle.id} · Pin {vehicle.battery_percent}%
                          {showPrice ? ` · ${formatVnd(vehicle.first_30_minutes_price)}/30p` : ''}
                        </span>
                      </span>
                      {isSelected && <Icon name="check" size={16} />}
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
