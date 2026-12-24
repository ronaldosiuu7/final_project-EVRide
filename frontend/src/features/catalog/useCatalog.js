import { useMemo } from 'react';
import { useAsync } from '../../lib/useAsync.js';
import { api } from '../../lib/api.js';
import { stableStringify } from '../../lib/fetchHelpers.js';
import {
  fetchAllStations,
  fetchAllVehicles,
  fetchStationById,
  fetchStationPage,
  fetchVehiclesForStation,
  resolveStationNames,
  stationNameMap,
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

// One explicit page of the station catalog (search/filter/paging owned by
// stationCatalog.fetchStationPage). Deps key on the serialized filter so an
// inline filter object from the caller does not refetch on every render.
export function useStationPage({ q = '', filter, page = 1, pageSize = 20, enabled = true } = {}) {
  const filterKey = stableStringify(filter ?? {});
  return useAsync(
    ({ signal }) => fetchStationPage({ q, filter, page, pageSize, signal }),
    [q, filterKey, page, pageSize],
    { enabled },
  );
}

// Single-station / single-vehicle detail reads (origin station, trip vehicle
// telemetry): plain useAsync passthroughs keyed by the stringified id, no
// cache at this layer — freshness stays with stationCatalog / the caller.
export function useStationById(id, { enabled = true, refreshKey = undefined } = {}) {
  return useAsync(
    ({ signal }) => fetchStationById(id, { signal }),
    [String(id), refreshKey],
    { enabled: enabled && Boolean(id) },
  );
}

export function useVehicleDetail(id, { enabled = true, refreshKey = undefined } = {}) {
  return useAsync(
    ({ signal }) => api.vehicle(id, { signal }),
    [String(id), refreshKey],
    { enabled: enabled && Boolean(id) },
  );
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

// Shared landing catalog data: every vehicle, the station catalog, and the
// resolved station-name map. One fetch feeds VehiclesSection, HowSection
// and PricingSection; sections stay presentational and receive plain state.
export function useLandingCatalog() {
  const stationCatalogQuery = useAllStations();
  const catalogStations = useMemo(
    () => stationCatalogQuery.data ?? [],
    [stationCatalogQuery.data],
  );

  const vehiclesQuery = useAllVehicles();
  const vehicles = useMemo(
    () => vehiclesQuery.data ?? [],
    [vehiclesQuery.data],
  );

  const catalogStationNames = useMemo(
    () => stationNameMap(catalogStations),
    [catalogStations],
  );

  // Vehicle cards reference station ids that may fall outside the first catalog page.
  const missingStationIds = useMemo(() => {
    if (stationCatalogQuery.loading || vehiclesQuery.loading) return [];
    return Array.from(new Set(
      vehicles.map((vehicle) => vehicle.current_station_id).filter(Boolean),
    )).filter((id) => !catalogStationNames[id]);
  }, [catalogStationNames, stationCatalogQuery.loading, vehicles, vehiclesQuery.loading]);
  // Already-swept catalog goes in as `known`: only genuinely missing ids
  // pay a per-id GET, never a second full sweep.
  const missingNamesQuery = useResolvedStationNames(missingStationIds, catalogStations);
  const missingNamesData = missingNamesQuery.data;

  const stationNames = useMemo(
    () => ({ ...(missingNamesData ?? {}), ...catalogStationNames }),
    [catalogStationNames, missingNamesData],
  );

  return {
    stationCatalogQuery,
    vehiclesQuery,
    catalogStations,
    stationNames,
    reloadVehicles: vehiclesQuery.reload,
  };
}
