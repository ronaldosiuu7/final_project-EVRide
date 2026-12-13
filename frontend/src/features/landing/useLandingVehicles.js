import { useMemo } from 'react';
import { useAllStations, useAllVehicles, useResolvedStationNames } from '../catalog/useCatalog.js';
import { priceRangeForVehicles, stationNameMap } from '../catalog/stationCatalog.js';

// Shared landing catalog data: every vehicle, the station catalog, the
// resolved station-name map, and the hero price range. One fetch feeds
// Hero, VehiclesSection, HowSection and PricingSection; sections stay
// presentational and receive plain state.
export function useLandingVehicles() {
  const stationCatalogQuery = useAllStations();
  const catalogStations = stationCatalogQuery.data ?? [];

  const vehiclesQuery = useAllVehicles();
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
  const missingNamesQuery = useResolvedStationNames(missingStationIds);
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
