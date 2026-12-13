import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../catalog/stationCatalog.js', () => ({
  fetchAllStations: vi.fn(),
  fetchAllVehicles: vi.fn(),
}));

vi.mock('../../lib/api.js', () => ({
  api: {
    analyticsRevenue: vi.fn(),
    getTickets: vi.fn(),
  },
}));

import { adminData, deriveAdminOverview } from './adminData.js';
import { fetchAllStations, fetchAllVehicles } from '../catalog/stationCatalog.js';
import { api } from '../../lib/api.js';

describe('deriveAdminOverview', () => {
  it('counts vehicles by status from the swept fleet', () => {
    const overview = deriveAdminOverview([], [
      { status: 'AVAILABLE' }, { status: 'AVAILABLE' }, { status: 'IN_RENT' },
    ]);
    expect(overview.vehiclesByStatus).toEqual([
      { status: 'AVAILABLE', count: 2 },
      { status: 'IN_RENT', count: 1 },
    ]);
  });

  it('flags stations at or under 20% free spaces, emptiest first', () => {
    const overview = deriveAdminOverview([
      { id: 1, capacity: 10, available_spaces: 2 },
      { id: 2, capacity: 10, available_spaces: 9 },
      { id: 3, capacity: 10, available_spaces: 0 },
      { id: 4, capacity: 0, available_spaces: 0 },
    ], []);
    expect(overview.nearFullStations.map((s) => s.id)).toEqual([3, 1]);
  });
});

describe('adminData (real adapters)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists stations/vehicles through the catalog sweeps with the caller signal', async () => {
    const signal = new AbortController().signal;
    fetchAllStations.mockResolvedValue([{ id: 1 }]);
    fetchAllVehicles.mockResolvedValue([{ id: 9 }]);
    await expect(adminData.listStations({ signal })).resolves.toEqual([{ id: 1 }]);
    await expect(adminData.listVehicles({ signal })).resolves.toEqual([{ id: 9 }]);
    expect(fetchAllStations).toHaveBeenCalledWith({ signal });
    expect(fetchAllVehicles).toHaveBeenCalledWith({ signal });
  });

  it('unwraps total_revenue from the analytics envelope', async () => {
    api.analyticsRevenue.mockResolvedValue({ data: { total_revenue: '123400.00' }, meta: {} });
    await expect(adminData.revenue({})).resolves.toBe('123400.00');
    api.analyticsRevenue.mockResolvedValue({ data: {}, meta: {} });
    await expect(adminData.revenue({})).resolves.toBeNull();
  });

  it('unwraps the recent-tickets page, tolerating non-array payloads', async () => {
    api.getTickets.mockResolvedValue({ data: [{ id: 7 }], meta: {} });
    await expect(adminData.recentTickets({})).resolves.toEqual([{ id: 7 }]);
    expect(api.getTickets).toHaveBeenCalledWith({ page: 1, page_size: 5 }, expect.anything());
    api.getTickets.mockResolvedValue({ data: null, meta: {} });
    await expect(adminData.recentTickets({})).resolves.toEqual([]);
  });
});
