import { useAsync } from '../../lib/useAsync.js';
import {
  fetchAllStations,
  fetchAllVehicles,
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

export function useResolvedStationNames(ids) {
  const wanted = [...new Set(
    (ids ?? []).filter((id) => id !== null && id !== undefined && id !== '').map(String),
  )];
  const key = wanted.join(',');
  return useAsync(
    ({ signal }) => resolveStationNames(wanted, { signal }),
    [key],
    { enabled: wanted.length > 0 },
  );
}
