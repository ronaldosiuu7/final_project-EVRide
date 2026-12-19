// Field names verified against backend app/schemas/fleet.py: latitude/longitude are strings,
// available_vehicle_count and available_spaces are numbers.

export function toLatLng(station) {
  const lat = Number(station?.latitude ?? station?.lat);
  const lng = Number(station?.longitude ?? station?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return [lat, lng];
}

export function groupStationPins(stations, project) {
  const groups = [];
  for (const station of stations) {
    const point = toLatLng(station);
    if (!point) continue;
    const { x, y } = project(point);
    // Match the 44px hit area around the first pin in each group.
    const group = groups.find(g => Math.abs(g.x - x) < 44 && Math.abs(g.y - y) < 44);
    if (group) group.stations.push(station);
    else groups.push({ x, y, stations: [station] });
  }
  return groups.map(group => group.stations);
}

export function haversine(a, b) {
  if (!a || !b) return null;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const [lat1, lon1] = a;
  const [lat2, lon2] = b;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

// Total distance walked by a GPS trail, summing consecutive valid points in
// array order. Points with non-finite coordinates are skipped without
// breaking the chain (the next valid point steps from the last valid one).
// Returns null until at least one step was counted, so callers show no data
// instead of 0 km.
export function trailDistanceMeters(points) {
  const list = Array.isArray(points) ? points : [];
  let total = 0;
  let prev = null;
  let counted = false;
  list.forEach((point) => {
    const lat = Number(point?.latitude);
    const lng = Number(point?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const cursor = [lat, lng];
    if (prev) {
      const step = haversine(prev, cursor);
      if (step != null) { total += step; counted = true; }
    }
    prev = cursor;
  });
  return counted ? total : null;
}

export function formatDistance(meters) {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return null;
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function pinCount(station, mode) {
  if (mode === 'return') return Number(station?.available_spaces ?? 0);
  return Number(station?.available_vehicle_count ?? 0);
}

export function pinTone(station, mode) {
  const count = pinCount(station, mode);
  if (count >= 3) return 'high';
  if (count >= 1) return 'medium';
  return 'low';
}
