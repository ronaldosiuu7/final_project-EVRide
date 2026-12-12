import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '../../styles/map.css';
import { pinCount, pinTone, toLatLng } from './mapUtils.js';
import { useTheme } from '../../lib/theme.jsx';

const DEFAULT_CENTER = [21.0285, 105.8542];
const TILE_LAYERS = {
  light: {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
  },
  dark: {
    // CARTO's raster basemaps now demand an API key (watermark tiles), so the
    // dark layer uses Esri's keyless Dark Gray Canvas raster instead.
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, HERE, Garmin, &copy; OpenStreetMap contributors',
  },
};

export default function StationMap({
  stations = [],
  mode = 'pickup',
  selectedId = null,
  onSelectStation,
  onUserPosition,
  focusPosition = null,
  userPosition = null,
  destination = null,
  className = '',
  height,
  viewMode = null,
}) {
  const { resolvedTheme } = useTheme();
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const tileLayerRef = useRef(null);
  const tileThemeRef = useRef(null);
  const markerLayerRef = useRef(null);
  const userMarkerRef = useRef(null);
  const destinationMarkerRef = useRef(null);
  const fittedRef = useRef(false);
  const selectRef = useRef(onSelectStation);
  const positionRef = useRef(onUserPosition);
  selectRef.current = onSelectStation;
  positionRef.current = onUserPosition;

  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return undefined;
    const map = L.map(containerRef.current, { zoomControl: false }).setView(DEFAULT_CENTER, 13);
    const initialTiles = TILE_LAYERS[resolvedTheme] || TILE_LAYERS.light;
    tileLayerRef.current = L.tileLayer(initialTiles.url, {
      maxZoom: 19,
      attribution: initialTiles.attribution,
    }).addTo(map);
    tileThemeRef.current = resolvedTheme;
    markerLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(containerRef.current);
    // The route-stage fade finishes around 280-340ms; re-measure once it settles.
    const settle = setTimeout(() => map.invalidateSize(), 340);

    return () => {
      clearTimeout(settle);
      observer.disconnect();
      map.remove();
      tileLayerRef.current = null;
      tileThemeRef.current = null;
      mapRef.current = null;
      markerLayerRef.current = null;
      userMarkerRef.current = null;
      destinationMarkerRef.current = null;
      fittedRef.current = false;
    };
  }, []);

  // Swap only the tile URL on theme change — never recreate the map, so the
  // current view, markers and any in-flight flyTo survive the toggle.
  useEffect(() => {
    const layer = tileLayerRef.current;
    if (!layer || tileThemeRef.current === resolvedTheme) return;
    const next = TILE_LAYERS[resolvedTheme] || TILE_LAYERS.light;
    layer.setUrl(next.url);
    layer.options.attribution = next.attribution;
    tileThemeRef.current = resolvedTheme;
  }, [resolvedTheme]);

  useEffect(() => {
    const layer = markerLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    stations.forEach((station) => {
      const latlng = toLatLng(station);
      if (!latlng) return;
      const active = String(station.id) === String(selectedId);
      const count = pinCount(station, mode);
      const icon = L.divIcon({
        className: 'ev-pin-wrap',
        html: `<div class="ev-pin ev-pin--${pinTone(station, mode)}${active ? ' is-active' : ''}"><span>${count}</span></div>`,
        iconSize: [44, 44],
        iconAnchor: [22, 22],
      });
      const marker = L.marker(latlng, { icon, zIndexOffset: active ? 1000 : 0 });
      const tooltip = document.createElement('div');
      tooltip.textContent = `${station.name || 'Trạm EVRide'}${station.address ? ` — ${station.address}` : ''}`;
      marker.bindTooltip(tooltip, { direction: 'top', offset: [0, -16] });
      marker.on('click', () => {
        mapRef.current?.flyTo(latlng, 16, { duration: 0.6 });
        selectRef.current?.(station);
      });
      layer.addLayer(marker);
    });

    if (!fittedRef.current && !focusPosition) {
      const points = stations.map(toLatLng).filter(Boolean);
      if (points.length && mapRef.current) {
        mapRef.current.fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 15 });
        fittedRef.current = true;
      }
    }
  }, [stations, mode, selectedId, focusPosition]);

  useEffect(() => {
    if (!focusPosition || !mapRef.current) return;
    mapRef.current.flyTo(focusPosition, 16, { duration: 0.6 });
  }, [focusPosition]);

  // Mobile map/list switch: re-measure right after the panel becomes visible.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !viewMode) return undefined;
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      map.invalidateSize();
      timer = setTimeout(() => map.invalidateSize(), 320);
    });
    return () => { cancelAnimationFrame(frame); if (timer) clearTimeout(timer); };
  }, [viewMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (userMarkerRef.current) {
      map.removeLayer(userMarkerRef.current);
      userMarkerRef.current = null;
    }
    if (userPosition) {
      userMarkerRef.current = L.marker(userPosition, {
        icon: L.divIcon({ className: 'ev-pin-wrap', html: '<div class="ev-user-dot"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
        zIndexOffset: 900,
      }).addTo(map);
    }
  }, [userPosition]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (destinationMarkerRef.current) {
      map.removeLayer(destinationMarkerRef.current);
      destinationMarkerRef.current = null;
    }
    if (destination) {
      destinationMarkerRef.current = L.marker(destination, {
        icon: L.divIcon({ className: 'ev-pin-wrap', html: '<div class="ev-destination-dot">★</div>', iconSize: [30, 30], iconAnchor: [15, 15] }),
        zIndexOffset: 800,
      }).addTo(map);
    }
  }, [destination]);

  const fitAll = () => {
    const map = mapRef.current;
    if (!map) return;
    const points = stations.map(toLatLng).filter(Boolean);
    if (!points.length) {
      setMessage('Chưa có trạm hợp lệ để hiển thị.');
      return;
    }
    setMessage('');
    map.fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 16 });
  };

  const locate = () => {
    setMessage('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setMessage('Trình duyệt không hỗ trợ định vị. Bản đồ vẫn hoạt động bình thường.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const latlng = [position.coords.latitude, position.coords.longitude];
        positionRef.current?.(latlng);
        mapRef.current?.flyTo(latlng, 15, { duration: 0.7 });
      },
      (error) => {
        setMessage(error?.code === 1
          ? 'Bạn đã từ chối quyền định vị. Bản đồ vẫn hoạt động bình thường.'
          : 'Không lấy được vị trí. Bản đồ vẫn hoạt động bình thường.');
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    );
  };

  return (
    <div className={`ev-map ${className}`} style={height ? { height } : undefined}>
      <div className="ev-map-canvas" ref={containerRef} />
      <div className="ev-map-controls">
        <button type="button" aria-label="Phóng to" onClick={() => mapRef.current?.zoomIn()}>＋</button>
        <button type="button" aria-label="Thu nhỏ" onClick={() => mapRef.current?.zoomOut()}>−</button>
        <button type="button" onClick={fitAll}>Xem tất cả</button>
        <button type="button" onClick={locate}>Định vị của tôi</button>
      </div>
      {message && <p className="ev-map-notice" role="status">{message}</p>}
    </div>
  );
}
