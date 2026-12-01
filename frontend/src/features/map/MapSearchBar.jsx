import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../../lib/icons.jsx';
import { normalizeText } from './mapUtils.js';

export default function MapSearchBar({ stations, filters, onFiltersChange, onSelectStation, onChoosePlace, hasReferencePoint }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [places, setPlaces] = useState([]);
  const rootRef = useRef(null);

  useEffect(() => {
    const onDoc = (event) => { if (!rootRef.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('click', onDoc);
    return () => document.removeEventListener('click', onDoc);
  }, []);

  useEffect(() => {
    const term = query.trim();
    if (!term) { setPlaces([]); return undefined; }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=vn&limit=5&q=${encodeURIComponent(term)}`;
        const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
        if (!response.ok) return;
        const data = await response.json();
        setPlaces(Array.isArray(data) ? data : []);
      } catch (error) {
        if (error?.name !== 'AbortError') setPlaces([]); // silently ignore network/rate-limit errors
      }
    }, 400);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query]);

  const term = normalizeText(query.trim());
  const localMatches = term
    ? stations.filter((station) => normalizeText(`${station.name || ''} ${station.address || ''}`).includes(term)).slice(0, 5)
    : [];

  const chooseStation = (station) => {
    onSelectStation?.(station);
    setQuery('');
    setOpen(false);
  };

  const choosePlace = (place) => {
    onChoosePlace?.({
      name: place.display_name || place.name || 'Địa điểm',
      lat: Number(place.lat),
      lng: Number(place.lon ?? place.lng),
    });
    setQuery('');
    setOpen(false);
  };

  const chips = [
    { key: 'all', label: 'Tất cả trạm', icon: 'grid' },
    { key: 'available', label: 'Còn xe sẵn sàng', icon: 'bike' },
    { key: 'return', label: 'Còn chỗ trả xe', icon: 'pin' },
    { key: 'nearest', label: 'Gần nhất', icon: 'route', disabled: !hasReferencePoint },
  ];

  return (
    <div className="ev-search" ref={rootRef}>
      <div className="ev-search-input">
        <Icon name="search" size={18} />
        <input
          type="search"
          value={query}
          placeholder="Tìm trạm hoặc địa điểm bất kỳ…"
          aria-label="Tìm trạm hoặc địa điểm"
          onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
        />
        {query && <button type="button" aria-label="Xóa tìm kiếm" onClick={() => { setQuery(''); setPlaces([]); }}><Icon name="close" size={16} /></button>}
      </div>

      {open && term && (
        <div className="ev-search-dropdown">
          {localMatches.length > 0 && (
            <div className="ev-search-group">
              <p className="ev-search-group-title">Trạm EVRide khớp từ khóa</p>
              {localMatches.map((station) => (
                <button type="button" key={station.id} onClick={() => chooseStation(station)}>
                  <Icon name="pin" size={16} />
                  <span><strong>{station.name}</strong><small>{station.address}</small></span>
                </button>
              ))}
            </div>
          )}
          {places.length > 0 && (
            <div className="ev-search-group">
              <p className="ev-search-group-title">Địa điểm trên bản đồ</p>
              {places.map((place, index) => (
                <button type="button" key={`${place.place_id || place.osm_id || index}`} onClick={() => choosePlace(place)}>
                  <Icon name="route" size={16} />
                  <span><strong>{place.display_name?.split(',')[0] || 'Địa điểm'}</strong><small>{place.display_name}</small></span>
                </button>
              ))}
            </div>
          )}
          {!localMatches.length && !places.length && <p className="ev-search-empty">Không tìm thấy trạm hoặc địa điểm phù hợp.</p>}
        </div>
      )}

      <div className="ev-search-chips" role="group" aria-label="Bộ lọc nhanh">
        {chips.map((chip) => (
          <button
            type="button"
            key={chip.key}
            className={(chip.key === 'nearest' ? filters.sortNearest : filters.quick === chip.key) ? 'is-active' : ''}
            disabled={chip.disabled}
            onClick={() => {
              if (chip.key === 'nearest') onFiltersChange({ ...filters, sortNearest: !filters.sortNearest });
              else onFiltersChange({ ...filters, quick: chip.key });
            }}
          >
            <Icon name={chip.icon} size={15} /> {chip.label}
          </button>
        ))}
      </div>
    </div>
  );
}
