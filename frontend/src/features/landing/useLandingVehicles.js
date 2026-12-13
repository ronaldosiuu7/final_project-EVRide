import { useMemo } from 'react';
import { useAllStations, useAllVehicles, useResolvedStationNames } from '../catalog/useCatalog.js';
import { stationNameMap } from '../catalog/stationCatalog.js';

// Shared landing catalog data: every vehicle, the station catalog, and the
// resolved station-name map. One fetch feeds VehiclesSection, HowSection
// and PricingSection; sections stay presentational and receive plain state.
export function useLandingVehicles() {
  const stationCatalogQuery = useAllStations();
  const catalogStations = stationCatalogQuery.data ?? [];

  const vehiclesQuery = useAllVehicles();
  const vehicles = vehiclesQuery.data ?? [];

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
    vehiclesQuery,
    catalogStations,
    stationNames,
    reloadVehicles: vehiclesQuery.reload,
  };
}
