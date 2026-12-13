import { useAsync } from '../../lib/useAsync.js';
import {
  fetchAllStations,
  fetchAllVehicles,
  fetchVehiclesForStation,
  resolveStationNames,
  vehicleNameMap,
} from './stationCatalog.js';

// Catalog read hooks: the one wiring for fleet-wide sweeps and name
// resolution. Each hook passes the useAsync shape through untouched
// (data stays null until first load), so callers keep their existing
// loading/error/reload handling. No long-lived cache: sweeps still
// refetch per mount, exactly like the direct useAsync calls they replace.

export function useAllStations({ enabled = true } = {}) {
  return useAsync(({ signal }) => fetchAllStations({ signal }), [], { enabled });
}

export function useAllVehicles({ enabled = true } = {}) {
  return useAsync(({ signal }) => fetchAllVehicles({ signal }), [], { enabled });
}

export function useVehicleNameMap() {
  return useAsync(
    async ({ signal }) => vehicleNameMap(await fetchAllVehicles({ signal })),
    [],
  );
}

// Vehicles of one selected station (the fetch→select grammar every map /
// drawer surface shared verbatim): disabled until a station is picked.
export function useVehiclesForStation(stationId, { enabled = true } = {}) {
  return useAsync(
    ({ signal }) => fetchVehiclesForStation(stationId, { signal }),
    [stationId],
    { enabled: enabled && Boolean(stationId) },
  );
}

export function useResolvedStationNames(ids, known) {
  const wanted = [...new Set(
    (ids ?? []).filter((id) => id !== null && id !== undefined && id !== '').map(String),
  )];
  const key = wanted.join(',');
  // Known stations participate in the key by content, so a sweep landing
  // mid-resolution re-runs against what the caller now already knows.
  const knownKey = Array.isArray(known)
    ? known.map((station) => `${station?.id ?? ''}:${station?.name ?? ''}`).join(',')
    : '';
  return useAsync(
    ({ signal }) => resolveStationNames(wanted, { signal, known }),
    [key, knownKey],
    { enabled: wanted.length > 0 },
  );
}
