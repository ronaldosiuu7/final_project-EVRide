import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '../../styles/map.css';
import { formatDistance, groupStationPins, haversine, pinCount, pinTone, toLatLng } from './mapUtils.js';
import { useTheme } from '../../lib/theme.jsx';
import { ToneBadge } from '../../lib/primitives.jsx';
import { directionsUrlForStation } from '../catalog/stationCatalog.js';
import { getStationPinState } from '../../utils/mapHelpers.js';
import {
  formatCountDisplay,
  formatStationHours,
  getStationOpenStatus,
  getStationRentableCount,
  getStationReturnSpaceCount,
} from '../../utils/fleetDisplay.js';

const DEFAULT_CENTER = [21.0285, 105.8542];
function fitStations(map, points, maxZoom) {
  const compact = map.getSize().x < 600 && map.getSize().y >= 300;
  map.fitBounds(points, {
    animate: false,
    paddingTopLeft: [32, compact ? 90 : 40],
    paddingBottomRight: [32, compact ? 122 : 40],
    maxZoom,
  });
}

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
  selectedId,
  onSelectStation,
  onUserPosition,
  focusPosition = null,
  userPosition = null,
  destination = null,
  className = '',
  height,
  viewMode = null,
  resizeSignal = null,
  // Develop-surface aliases (customer list/detail, admin): mode discriminates
  // the surface, so pickup/return callers keep the bare map unchanged.
  selectedStationId,
  userLocation = null,
  onUserLocationChange = null,
  onEditStation = null,
  singleStation = false,
  heightVariant = 'default',
  ariaLabel = 'Bản đồ vị trí các trạm xe máy điện EVRide',
}) {
  const isDevelopSurface = mode === 'customer' || mode === 'admin';
  const [internalId, setInternalId] = useState(null);
  const effectiveSelectedId = selectedId != null
    ? selectedId
    : selectedStationId != null
      ? selectedStationId
      : (selectedId === undefined && selectedStationId === undefined ? internalId : null);
  const loc = userPosition ?? userLocation;
  const locLat = loc ? Number(Array.isArray(loc) ? loc[0] : loc.lat) : NaN;
  const locLng = loc ? Number(Array.isArray(loc) ? loc[1] : loc.lng) : NaN;
  const userLatLng = useMemo(
    () => (Number.isFinite(locLat) && Number.isFinite(locLng) ? [locLat, locLng] : null),
    [locLat, locLng],
  );
  const selectedStation = singleStation
    ? (stations.find((s) => toLatLng(s)) || null)
    : (stations.find((s) => String(s.id) === String(effectiveSelectedId)) || null);
  const { resolvedTheme } = useTheme();
  const initialDevelopSurfaceRef = useRef(isDevelopSurface);
  const initialThemeRef = useRef(resolvedTheme);
  const selectedStationRef = useRef(selectedStation);
  selectedStationRef.current = selectedStation;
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
  const [zoom, setZoom] = useState(13);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return undefined;
    const map = L.map(containerRef.current, {
      zoomControl: false,
      scrollWheelZoom: !initialDevelopSurfaceRef.current,
    }).setView(DEFAULT_CENTER, 13);
    if (initialDevelopSurfaceRef.current) {
      map.on('focus click', () => map.scrollWheelZoom.enable());
      map.on('mouseout', () => map.scrollWheelZoom.disable());
    }
    const initialTiles = TILE_LAYERS[initialThemeRef.current] || TILE_LAYERS.light;
    tileLayerRef.current = L.tileLayer(initialTiles.url, {
      maxZoom: 19,
      attribution: initialTiles.attribution,
    }).addTo(map);
    tileThemeRef.current = initialThemeRef.current;
    markerLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    map.on('zoomend', () => setZoom(map.getZoom()));
    const observer = new ResizeObserver(() => {
      if (map.getContainer().clientWidth) map.invalidateSize();
    });
    observer.observe(containerRef.current);
    return () => {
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

  useEffect(() => {
    if (viewMode === 'map') mapRef.current?.invalidateSize();
  }, [viewMode]);

  // Additive hook for overlays (e.g. the explorer's mobile sheet) whose
  // open/closed state should re-measure Leaflet without changing the map's
  // container size. Default null keeps all existing callers untouched.
  useEffect(() => {
    if (resizeSignal == null) return;
    mapRef.current?.invalidateSize();
  }, [resizeSignal]);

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
    const map = mapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();
    const groups = mode === 'pickup' && zoom < map.getMaxZoom()
      ? groupStationPins(stations, point => map.project(point, zoom))
      : stations.map(station => [station]);
    groups.forEach(group => {
      const [station] = group;
      const latlng = toLatLng(station);
      if (!latlng) return;
      const active = singleStation || String(station.id) === String(effectiveSelectedId);
      let icon;
      let tooltipText = `${station.name || 'Trạm EVRide'}${station.address ? ` — ${station.address}` : ''}`;
      if (group.length > 1) {
        tooltipText = `Phóng to để xem ${group.length} trạm`;
        icon = L.divIcon({
          className: 'ev-pin-cluster',
          html: `<strong>${group.length}</strong>trạm`,
          iconSize: [44, 44],
        });
      } else if (isDevelopSurface) {
        const pinState = getStationPinState(station, mode);
        icon = L.divIcon({
          className: 'ev-map-pin-wrapper',
          html: `<div class="ev-map-pin ev-map-pin--${pinState.tone}${active ? ' is-selected' : ''}">${pinState.badgeText}</div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        tooltipText = `${station.name || 'Trạm EVRide'} — ${pinState.statusText}`;
      } else {
        const count = pinCount(station, mode);
        icon = L.divIcon({
          className: 'ev-pin-wrap',
          html: `<div class="ev-pin ev-pin--${pinTone(station, mode)}${active ? ' is-active' : ''}"><span>${count}</span></div>`,
          iconSize: [44, 44],
          iconAnchor: [22, 22],
        });
      }
      const marker = L.marker(latlng, { icon, title: tooltipText, zIndexOffset: active ? 1000 : 0 });
      const tooltip = document.createElement('div');
      tooltip.textContent = tooltipText;
      marker.bindTooltip(tooltip, {
        direction: 'top',
        offset: isDevelopSurface ? [0, -34] : [0, -16],
        ...(isDevelopSurface ? { className: 'ev-map-tooltip' } : {}),
      });
      marker.on('click', () => {
        if (group.length > 1) {
          fitStations(map, group.map(toLatLng), Math.min(zoom + 2, map.getMaxZoom()));
          return;
        }
        setInternalId(String(station.id));
        mapRef.current?.flyTo(latlng, 16, { duration: 0.6 });
        selectRef.current?.(station);
      });
      layer.addLayer(marker);
    });

    if (!fittedRef.current && !focusPosition) {
      const points = stations.map(toLatLng).filter(Boolean);
      if (singleStation && points.length === 1) {
        map.setView(points[0], 16);
        fittedRef.current = true;
      } else if (points.length) {
        fitStations(map, points, 15);
        fittedRef.current = true;
      }
    }
  }, [stations, mode, effectiveSelectedId, focusPosition, isDevelopSurface, singleStation, zoom]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || mode !== 'pickup' || focusPosition || singleStation) return;
    const refit = ({ oldSize, newSize }) => {
      if (oldSize.x === newSize.x || !newSize.x || !newSize.y) return;
      const points = stations.map(toLatLng).filter(Boolean);
      if (points.length) fitStations(map, points, 15);
    };
    map.on('resize', refit);
    return () => map.off('resize', refit);
  }, [stations, mode, focusPosition, singleStation]);

  useEffect(() => {
    if (!focusPosition || !mapRef.current) return;
    mapRef.current.flyTo(focusPosition, 16, { duration: 0.6 });
  }, [focusPosition]);

  // Develop surfaces pan to a caller-selected station (e.g. list "focus" action).
  useEffect(() => {
    const map = mapRef.current;
    const station = selectedStationRef.current;
    if (!isDevelopSurface || singleStation || !map || !station) return;
    const target = toLatLng(station);
    if (!target) return;
    const reduced = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    map.panTo(target, { animate: !reduced });
    if (map.getZoom() < 14) map.setZoom(14);
  }, [isDevelopSurface, singleStation, selectedStation?.id]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (userMarkerRef.current) {
      map.removeLayer(userMarkerRef.current);
      userMarkerRef.current = null;
    }
    if (userLatLng) {
      userMarkerRef.current = L.marker(userLatLng, {
        icon: L.divIcon({ className: 'ev-pin-wrap', html: '<div class="ev-user-dot"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
        zIndexOffset: 900,
      }).addTo(map);
    }
  }, [userLatLng]);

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
    if (userLatLng) points.push(userLatLng);
    if (!points.length) {
      setMessage('Chưa có trạm hợp lệ để hiển thị.');
      return;
    }
    setMessage('');
    fitStations(map, points, 16);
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
        onUserLocationChange?.({ lat: latlng[0], lng: latlng[1] });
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

  const canvas = (
    <div
      className={`ev-map ${className}`}
      style={height || isDevelopSurface
        ? { height: height ?? '100%', ...(isDevelopSurface ? { minHeight: 0 } : null) }
        : undefined}
    >
      <div className="ev-map-canvas" ref={containerRef} />
      <div className="ev-map-controls">
        <button type="button" aria-label="Phóng to" onClick={() => mapRef.current?.zoomIn()}>＋</button>
        <button type="button" aria-label="Thu nhỏ" onClick={() => mapRef.current?.zoomOut()}>−</button>
        <button type="button" onClick={fitAll}>Xem tất cả</button>
        <button type="button" className="ev-map-locate" aria-label="Định vị của tôi" onClick={locate}>
          <span className="ev-map-control-icon" aria-hidden="true">◎</span>
          <span className="ev-map-control-label">Định vị của tôi</span>
        </button>
      </div>
      {message && <p className="ev-map-notice" role="status">{message}</p>}
    </div>
  );

  if (!isDevelopSurface) return canvas;

  if (!stations.some((s) => toLatLng(s))) {
    return (
      <div className="ev-map-shell">
        <div className="ev-map-notice">Chưa có tọa độ trạm hợp lệ để hiển thị trên bản đồ.</div>
      </div>
    );
  }

  const legend = mode === 'admin'
    ? [
      ['is-available', 'Hoạt động ổn định'],
      ['is-return-only', 'Sắp đầy (≤ 1 chỗ)'],
      ['is-full', 'Đã đầy chỗ đỗ'],
      ['is-unavailable', 'Ngừng hoạt động'],
    ]
    : [
      ['is-available', 'Có xe sẵn sàng'],
      ['is-return-only', 'Hết xe · Còn chỗ trả'],
      ['is-unavailable', 'Ngoài giờ / Hết chỗ'],
      ...(userLatLng ? [['is-user', 'Vị trí của bạn']] : []),
    ];
  const directionsUrl = selectedStation ? directionsUrlForStation(selectedStation) : null;
  const distanceText = selectedStation && userLatLng
    ? formatDistance(haversine(userLatLng, toLatLng(selectedStation)))
    : null;
  const openStatus = selectedStation ? getStationOpenStatus(selectedStation) : null;

  return (
    <div className="ev-map-shell">
      <div className="ev-map-toolbar">
        <div className="ev-map-legend" aria-label="Chú thích trạng thái trạm trên bản đồ">
          {legend.map(([tone, label]) => (
            <span key={tone + label} className="ev-map-legend-item">
              <span className={`ev-map-legend-dot ${tone}`} />
              <span>{label}</span>
            </span>
          ))}
        </div>
        {singleStation && directionsUrl && (
          <div className="ev-map-actions">
            <a href={directionsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-primary">
              Chỉ đường Google Maps
            </a>
          </div>
        )}
      </div>
      {message && <div className="ev-map-notice is-warning" role="status">{message}</div>}
      <div
        className={`ev-map-viewport${heightVariant === 'compact' ? ' is-compact' : ''}`}
        role="region"
        aria-label={ariaLabel}
      >
        {canvas}
        {!singleStation && (
          <div className="ev-map-hint-pill" aria-hidden="true">
            Nhấn vào bản đồ để thu phóng · Chọn ghim xem chi tiết
          </div>
        )}
      </div>
      {!singleStation && selectedStation && (
        <div className="ev-map-selected-card" role="status" aria-live="polite">
          <div className="ev-map-selected-info">
            <div className="ev-map-selected-title-row">
              <h3 className="ev-map-selected-title">{selectedStation.name}</h3>
              {mode === 'admin' ? (
                <ToneBadge tone={selectedStation.status === 'ACTIVE' ? 'success' : 'danger'}>
                  {selectedStation.status === 'ACTIVE' ? 'Đang hoạt động' : 'Ngừng hoạt động'}
                </ToneBadge>
              ) : (
                <ToneBadge tone={openStatus.tone}>{openStatus.label}</ToneBadge>
              )}
              {distanceText && <ToneBadge tone="neutral">{`Cách ${distanceText}`}</ToneBadge>}
            </div>
            <div className="ev-map-selected-meta">
              <span>{selectedStation.address || 'Chưa cập nhật địa chỉ'}</span>
              <span>· Giờ mở cửa: {formatStationHours(selectedStation.opens_at, selectedStation.closes_at)}</span>
            </div>
            <div className="ev-map-selected-metrics">
              <span>
                Xe sẵn sàng:{' '}
                <strong>{formatCountDisplay(getStationRentableCount(selectedStation), 'xe')}</strong>
              </span>
              <span>
                Chỗ trả trống:{' '}
                <strong>{formatCountDisplay(getStationReturnSpaceCount(selectedStation), 'chỗ')}</strong>
              </span>
            </div>
          </div>
          <div className="ev-map-selected-actions">
            {mode === 'admin' ? (
              <>
                <Link
                  to={`/admin/vehicles?station_id=${encodeURIComponent(String(selectedStation.id))}`}
                  className="btn btn-sm btn-primary"
                >
                  Xem xe tại trạm
                </Link>
                {onEditStation && (
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => onEditStation(selectedStation)}>
                    Sửa trạm
                  </button>
                )}
              </>
            ) : (
              <>
                <Link
                  to={`/stations/${encodeURIComponent(String(selectedStation.id))}`}
                  className="btn btn-sm btn-primary"
                >
                  Xem xe &amp; Đặt giữ chỗ
                </Link>
                {directionsUrl && (
                  <a href={directionsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-secondary">
                    Chỉ đường
                  </a>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
