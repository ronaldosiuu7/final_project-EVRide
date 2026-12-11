import { useMemo } from 'react';
import { useAsync } from '../../lib/useAsync.js';
import {
  fetchAllStations,
  fetchAllVehicles,
  priceRangeForVehicles,
  resolveStationNames,
  stationNameMap,
} from '../catalog/stationCatalog.js';

// Shared landing catalog data: every vehicle, the station catalog, the
// resolved station-name map, and the hero price range. One fetch feeds
// Hero, VehiclesSection, HowSection and PricingSection; sections stay
// presentational and receive plain state.
export function useLandingVehicles() {
  const stationCatalogQuery = useAsync(({ signal }) => fetchAllStations({ signal }), []);
  const catalogStations = stationCatalogQuery.data ?? [];

  const vehiclesQuery = useAsync(({ signal }) => fetchAllVehicles({ signal }), []);
  const vehiclesState = {
    loading: vehiclesQuery.loading,
    data: vehiclesQuery.data ?? [],
    error: vehiclesQuery.error,
  };

  const catalogStationNames = useMemo(
    () => stationNameMap(catalogStations),
    [catalogStations],
  );

  // Vehicle cards reference station ids that may fall outside the first catalog page.
  const missingStationIds = useMemo(() => {
    if (stationCatalogQuery.loading || vehiclesState.loading) return [];
    return Array.from(new Set(
      vehiclesState.data.map((vehicle) => vehicle.current_station_id).filter(Boolean),
    )).filter((id) => !catalogStationNames[id]);
  }, [catalogStationNames, stationCatalogQuery.loading, vehiclesState.data, vehiclesState.loading]);
  const missingStationKey = missingStationIds.join(',');
  const missingNamesQuery = useAsync(
    ({ signal }) => resolveStationNames(missingStationIds, { signal }),
    [missingStationKey],
    { enabled: missingStationIds.length > 0 },
  );
  const missingNamesData = missingNamesQuery.data;

  const stationNames = useMemo(
    () => ({ ...(missingNamesData ?? {}), ...catalogStationNames }),
    [catalogStationNames, missingNamesData],
  );

  const priceRange = useMemo(
    () => priceRangeForVehicles(vehiclesState.data),
    [vehiclesState.data],
  );

  return {
    vehiclesState,
    catalogStations,
    stationNames,
    priceRange,
    reloadVehicles: vehiclesQuery.reload,
  };
}
