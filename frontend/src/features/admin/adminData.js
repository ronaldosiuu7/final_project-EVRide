import {
  mockAnalyticsOverviewResponse,
  mockStations,
  mockVehicles,
} from '../../utils/mockData.js';

// Admin data seam: the only module admin pages cross to reach admin data.
// Intent names mirror api.listStations/listVehicles; like the catalog
// fetchAll* intents, results are unwrapped domain values (no transport
// envelope), so an HTTP adapter can later sit behind this same interface
// (list* over api + overview) without page changes. The mock adapter is
// the current implementation; mockData.js is its data source only.

const VEHICLE_STATUS_ALIASES = { RENTED: 'IN_RENT' };

function normalizeVehicleStatus(status) {
  return VEHICLE_STATUS_ALIASES[status] ?? status;
}

function normalizeVehicle(vehicle) {
  return { ...vehicle, status: normalizeVehicleStatus(vehicle.status) };
}

function normalizeStation(station) {
  return { ...station };
}

const mockAdminAdapter = {
  async listStations({ signal } = {}) {
    void signal;
    return mockStations.map(normalizeStation);
  },
  async listVehicles({ signal } = {}) {
    void signal;
    return mockVehicles.map(normalizeVehicle);
  },
  async overview({ signal } = {}) {
    void signal;
    const data = mockAnalyticsOverviewResponse.data;
    return {
      ...data,
      vehicles_by_status: data.vehicles_by_status.map((item) => ({
        ...item,
        status: normalizeVehicleStatus(item.status),
      })),
      near_full_stations: data.near_full_stations.map(normalizeStation),
      recent_tickets: data.recent_tickets.map((ticket) => ({ ...ticket })),
    };
  },
};

export const adminData = mockAdminAdapter;
