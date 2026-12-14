import React, { useEffect, useState } from 'react';
import { Icon } from '../../lib/icons.jsx';
import { useDebouncedValue } from '../../lib/hooks.js';

export default function QuickFinder({ filters, onChange, onSearch, models, loading }) {
  const [query, setQuery] = useState(filters.q || '');
  const debouncedQuery = useDebouncedValue(query, 350);

  useEffect(() => {
    if (debouncedQuery !== filters.q) onChange({ ...filters, q: debouncedQuery });
    // Only react to the debounced text; other filters are controlled by this component's own controls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQuery]);

  const toggle = (key) => (event) => onChange({ ...filters, [key]: event.target.checked });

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
          <p className="finder-label"><Icon name="sparkles" size={16} /> Tìm nhanh trạm xe phù hợp</p>
          <div className="finder-form">
            <div className="field">
              <Icon name="search" size={18} />
              <label className="sr-only" htmlFor="finder-q">Tìm theo tên trạm hoặc địa chỉ</label>
              <input id="finder-q" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Tên trạm, địa chỉ, quận…" autoComplete="off" spellCheck="false" />
            </div>
            <div className="field">
              <label className="sr-only" htmlFor="finder-model">Dòng xe</label>
              <select id="finder-model" value={filters.model || ''} onChange={(event) => onChange({ ...filters, model: event.target.value })}>
                <option value="">Mọi dòng xe</option>
                {models.map((model) => <option value={model} key={model}>{model}</option>)}
              </select>
            </div>
            <label className={`toggle-pill ${filters.has_available_vehicles ? 'is-active' : ''}`}>
              <input type="checkbox" checked={Boolean(filters.has_available_vehicles)} onChange={toggle('has_available_vehicles')} />
              <Icon name="bike" size={17} /> Còn xe
            </label>
            <label className={`toggle-pill ${filters.has_return_space ? 'is-active' : ''}`}>
              <input type="checkbox" checked={Boolean(filters.has_return_space)} onChange={toggle('has_return_space')} />
              <Icon name="pin" size={17} /> Có chỗ trả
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
