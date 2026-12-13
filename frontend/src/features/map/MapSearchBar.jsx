import React, { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../../lib/icons.jsx';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { useDebouncedValue } from '../../lib/hooks.js';
import {
  normalizeStationFilter,
  normalizeText,
  searchStationsByText,
} from '../catalog/stationCatalog.js';

// Station/place search: local station matches are instant; external places
// go through the shared debounce + useAsync pipeline (abort/sequence owned
// by the hook — the previous hand-rolled setTimeout+AbortController, and
// its empty-message flash during the debounce window, are gone).
export default function MapSearchBar({ stations, filters, onFiltersChange, onSelectStation, onChoosePlace, hasReferencePoint }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const listId = useId().replace(/:/g, '');

  useEffect(() => {
    const onDoc = (event) => { if (!rootRef.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('click', onDoc);
    return () => document.removeEventListener('click', onDoc);
  }, []);

  const debounced = useDebouncedValue(query.trim(), 400);
  const placesQuery = useAsync(
    ({ signal }) => api.searchPlaces(debounced, { signal }),
    [debounced],
    { enabled: Boolean(debounced) },
  );
  // External places are an enhancement over local matches: a failed/loading
  // place search simply contributes nothing (no error surface, no flash of
  // the empty message while the debounce is still pending).
  const places = placesQuery.data ?? [];
  const placesPending = Boolean(debounced) && placesQuery.loading && placesQuery.data == null;

  const term = normalizeText(query.trim());
  const localMatches = term ? searchStationsByText(stations, term).slice(0, 5) : [];
  const showDropdown = open && Boolean(term);
  const showEmpty = showDropdown && !localMatches.length && !places.length && !placesPending;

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

  const normalized = normalizeStationFilter(filters);
  // Single-select chips over the boolean model: 'available'/'return' each
  // set exactly one boolean; both-set (set elsewhere) activates no chip.
  const activeChip = normalized.hasAvailableVehicles && !normalized.hasReturnSpace
    ? 'available'
    : !normalized.hasAvailableVehicles && normalized.hasReturnSpace
      ? 'return'
      : !normalized.hasAvailableVehicles && !normalized.hasReturnSpace
        ? 'all'
        : null;
  const chipFilter = (key) => ({
    hasAvailableVehicles: key === 'available',
    hasReturnSpace: key === 'return',
    sortNearest: normalized.sortNearest,
  });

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
          role="combobox"
          aria-expanded={showDropdown}
          aria-controls={listId}
          aria-autocomplete="list"
          value={query}
          placeholder="Tìm trạm hoặc địa điểm bất kỳ…"
          aria-label="Tìm trạm hoặc địa điểm"
          onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
        />
        {query && <button type="button" aria-label="Xóa tìm kiếm" onClick={() => setQuery('')}><Icon name="close" size={16} /></button>}
      </div>

      {showDropdown && (
        <div className="ev-search-dropdown" role="listbox" id={listId}>
          {localMatches.length > 0 && (
            <div className="ev-search-group">
              <p className="ev-search-group-title">Trạm EVRide khớp từ khóa</p>
              {localMatches.map((station) => (
                <button type="button" role="option" aria-selected={false} key={station.id} onClick={() => chooseStation(station)}>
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
                <button type="button" role="option" aria-selected={false} key={`${place.place_id || place.osm_id || index}`} onClick={() => choosePlace(place)}>
                  <Icon name="route" size={16} />
                  <span><strong>{place.display_name?.split(',')[0] || 'Địa điểm'}</strong><small>{place.display_name}</small></span>
                </button>
              ))}
            </div>
          )}
          {showEmpty && <p className="ev-search-empty">Không tìm thấy trạm hoặc địa điểm phù hợp.</p>}
        </div>
      )}

      <div className="ev-search-chips" role="group" aria-label="Bộ lọc nhanh">
        {chips.map((chip) => (
          <button
            type="button"
            key={chip.key}
            className={(chip.key === 'nearest' ? normalized.sortNearest : activeChip === chip.key) ? 'is-active' : ''}
            disabled={chip.disabled}
            onClick={() => {
              if (chip.key === 'nearest') onFiltersChange({ ...normalized, sortNearest: !normalized.sortNearest });
              else onFiltersChange(chipFilter(chip.key));
            }}
          >
            <Icon name={chip.icon} size={15} /> {chip.label}
          </button>
        ))}
      </div>
    </div>
  );
}
