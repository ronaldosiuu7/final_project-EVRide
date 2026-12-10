import React, { useEffect, useState } from 'react';
import { Icon } from '../../lib/icons.jsx';
import { useDebouncedValue } from '../../lib/hooks.js';
import { normalizeStationFilter } from '../catalog/stationCatalog.js';

export default function QuickFinder({ filters, onChange, onSearch, loading }) {
  const [query, setQuery] = useState(filters.q || '');
  const debouncedQuery = useDebouncedValue(query, 350);

  useEffect(() => {
    if (debouncedQuery !== filters.q) onChange({ ...filters, q: debouncedQuery });
    // Only react to the debounced text; other filters are controlled by this component's own controls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQuery]);

  const normalized = normalizeStationFilter(filters);
  const toggleAvailableVehicles = (event) => onChange({ ...filters, ...normalized, hasAvailableVehicles: event.target.checked });
  const toggleReturnSpace = (event) => onChange({ ...filters, ...normalized, hasReturnSpace: event.target.checked });

  return (
    <div className="finder-wrap">
      <div className="container">
        <form
          className="finder"
          onSubmit={(event) => {
            event.preventDefault();
            if (query !== filters.q) onChange({ ...filters, q: query });
            onSearch();
          }}
          role="search"
          aria-label="Tìm trạm xe nhanh"
        >
          <p className="finder-label"><Icon name="sparkles" size={16} /> Tìm trạm có xe hoặc có chỗ trả</p>
          <div className="finder-form">
            <div className="field">
              <Icon name="search" size={18} />
              <label className="sr-only" htmlFor="finder-q">Tìm theo tên trạm hoặc địa chỉ</label>
              <input id="finder-q" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Tên trạm, địa chỉ, quận…" autoComplete="off" spellCheck="false" />
            </div>
            <label className={`toggle-pill ${normalized.hasAvailableVehicles ? 'is-active' : ''}`}>
              <input type="checkbox" checked={normalized.hasAvailableVehicles} onChange={toggleAvailableVehicles} />
              <Icon name="bike" size={17} /> Chỉ trạm còn xe thuê được
            </label>
            <label className={`toggle-pill ${normalized.hasReturnSpace ? 'is-active' : ''}`}>
              <input type="checkbox" checked={normalized.hasReturnSpace} onChange={toggleReturnSpace} />
              <Icon name="pin" size={17} /> Chỉ trạm còn chỗ trả xe
            </label>
            <button className="btn btn-teal finder-submit" type="submit" disabled={loading}>
              {loading ? 'Đang tìm…' : 'Tìm trạm'} <Icon name="arrowRight" size={17} />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
