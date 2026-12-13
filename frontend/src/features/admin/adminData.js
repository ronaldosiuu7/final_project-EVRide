import { api } from '../../lib/api.js';
import { fetchAllStations, fetchAllVehicles } from '../catalog/stationCatalog.js';

// Admin data seam over the REAL catalog + staff endpoints (the former
// mock adapter + fixture are deleted: a guarded route must never present
// fabricated operational data). Lists reuse the catalog sweeps landing/
// map/customer already depend on; revenue and recent tickets come from
// staff endpoints. Overview aggregates are derived client-side from the
// swept lists — no `/analytics/overview` endpoint exists, and the revenue
// endpoint (total_revenue) is the only money aggregate the backend offers.
export function deriveAdminOverview(stations, vehicles) {
  const byStatus = new Map();
  for (const vehicle of vehicles ?? []) {
    byStatus.set(vehicle.status, (byStatus.get(vehicle.status) ?? 0) + 1);
  }
  const nearFullStations = (stations ?? [])
    .filter((station) => (station.capacity ?? 0) > 0
      && (station.available_spaces ?? 0) / station.capacity <= 0.2)
    .sort((a, b) => (a.available_spaces ?? 0) - (b.available_spaces ?? 0));
  return {
    vehiclesByStatus: [...byStatus.entries()].map(([status, count]) => ({ status, count })),
    nearFullStations,
  };
}

export const adminData = {
  listStations: ({ signal } = {}) => fetchAllStations({ signal }),
  listVehicles: ({ signal } = {}) => fetchAllVehicles({ signal }),
  revenue: async ({ signal } = {}) => {
    const { data } = await api.analyticsRevenue({ signal });
    return data?.total_revenue ?? null;
  },
  recentTickets: async ({ signal } = {}) => {
    const { data } = await api.getTickets({ page: 1, page_size: 5 }, { signal });
    return Array.isArray(data) ? data : [];
  },
};
