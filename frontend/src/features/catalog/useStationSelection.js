import { useState } from 'react';
import { findStationById } from './stationCatalog.js';
import { toLatLng } from '../map/mapUtils.js';

// Selected-station state shared by the customer map sheet and the public
// explorer: the picked id, the map focus target, and the selectStation
// grammar (pick -> focus the pin). Vehicle selection stays with the
// customer sheet (its reset-on-select goes through `onSelect`), and the
// explorer's destination/sortNearest side effects stay in the explorer.
// Pure state logic — no Leaflet, map panes, or DOM touched here.
export function useStationSelection(stations, { onSelect } = {}) {
  const [selectedId, setSelectedId] = useState(null);
  const [focusPosition, setFocusPosition] = useState(null);

  const selectStation = (station) => {
    setSelectedId(station.id);
    onSelect?.();
    const latlng = toLatLng(station);
    if (latlng) setFocusPosition(latlng);
  };

  return {
    selectedId,
    setSelectedId,
    focusPosition,
    setFocusPosition,
    selectedStation: findStationById(stations, selectedId),
    selectStation,
  };
}
