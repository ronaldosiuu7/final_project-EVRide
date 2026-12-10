import { describe, expect, it } from 'vitest';
import { formatMoney } from '../../lib/format.js';
import { adminData } from './adminData.js';

// Conformance through the admin seam: pages consume these shapes, so the
// mock adapter must keep returning the demo datasets in unwrapped form.
describe('adminData.listStations', () => {
  it('returns the three demo stations with every field the station pages render', async () => {
    const stations = await adminData.listStations();
    expect(stations).toHaveLength(3);
    expect(stations.map((station) => station.id)).toEqual(['1', '2', '3']);
    expect(stations.map((station) => station.status)).toEqual(['ACTIVE', 'ACTIVE', 'INACTIVE']);
    expect(stations[0]).toEqual({
      id: '1',
      name: 'Trạm Cầu Giấy',
      address: '144 Xuân Thủy, Cầu Giấy, Hà Nội',
      latitude: 21.0368,
      longitude: 105.7826,
      capacity: 3,
      opens_at: null,
      closes_at: null,
      status: 'ACTIVE',
      occupied_spaces: 2,
      available_spaces: 1,
      available_vehicle_count: 1,
    });
    expect(stations[1]).toMatchObject({
      name: 'Trạm Thanh Xuân',
      opens_at: '06:00:00',
      closes_at: '22:00:00',
      capacity: 12,
      available_spaces: 10,
    });
  });
});

describe('adminData.listVehicles', () => {
  it('returns the five demo vehicles with every field the vehicle page renders', async () => {
    const vehicles = await adminData.listVehicles();
    expect(vehicles).toHaveLength(5);
    for (const vehicle of vehicles) {
      expect(vehicle).toMatchObject({
        id: expect.any(String),
        name: expect.any(String),
        type: expect.any(String),
        battery_percent: expect.any(Number),
        status: expect.any(String),
        daily_price: expect.any(String),
        deposit_amount: expect.any(String),
      });
      expect(vehicle).toHaveProperty('current_station_id');
    }
    expect(vehicles[0]).toMatchObject({
      id: '101',
      name: 'VinFast VF 3 - 30K-102.34',
      type: 'MINI_SUV',
      battery_percent: 92,
      status: 'AVAILABLE',
      current_station_id: '1',
      daily_price: '600000.00',
      deposit_amount: '3000000.00',
    });
    expect(vehicles[2]).toMatchObject({
      id: '103',
      current_station_id: null,
      daily_price: '1100000.00',
      deposit_amount: '7000000.00',
    });
  });

  it('speaks catalog status vocabulary: mock RENTED arrives as IN_RENT', async () => {
    const vehicles = await adminData.listVehicles();
    expect(vehicles.map((vehicle) => vehicle.status)).toEqual([
      'AVAILABLE',
      'RESERVED',
      'IN_RENT',
      'MAINTENANCE',
      'AVAILABLE',
    ]);
    expect(vehicles.map((vehicle) => vehicle.status)).not.toContain('RENTED');
  });
});

describe('adminData.overview', () => {
  it('returns the demo analytics fields the dashboard renders', async () => {
    const overview = await adminData.overview();
    expect(overview).toMatchObject({
      trip_count: 14,
      revenue: '12400000.00',
      average_trip_minutes: 185,
      customer_count: 11,
    });
    expect(overview.vehicles_by_status).toEqual([
      { status: 'AVAILABLE', count: 2 },
      { status: 'RESERVED', count: 1 },
      { status: 'IN_RENT', count: 1 },
      { status: 'MAINTENANCE', count: 1 },
    ]);
    expect(overview.near_full_stations.map((station) => station.id)).toEqual(['1']);
    expect(overview.near_full_stations[0]).toMatchObject({
      name: 'Trạm Cầu Giấy',
      capacity: 3,
      occupied_spaces: 2,
      available_spaces: 1,
    });
    expect(overview.recent_tickets).toHaveLength(2);
    expect(overview.recent_tickets[0]).toMatchObject({
      id: '701',
      rental_id: '501',
      title: 'Cảnh báo áp suất lốp trước bên phụ',
      status: 'IN_PROGRESS',
      created_at: '2026-10-21T02:15:00Z',
    });
    expect(overview.recent_tickets.map((ticket) => ticket.id)).toEqual(['701', '702']);
  });
});

describe('adminData seam contract', () => {
  it('accepts a catalog-style { signal } option on every intent', async () => {
    const { signal } = new AbortController();
    await expect(adminData.listStations({ signal })).resolves.toHaveLength(3);
    await expect(adminData.listVehicles({ signal })).resolves.toHaveLength(5);
    await expect(adminData.overview({ signal })).resolves.toMatchObject({ trip_count: 14 });
  });

  it('returns fresh copies so callers cannot mutate the fixture source', async () => {
    const first = await adminData.listVehicles();
    first[0].status = 'MUTATED';
    first.pop();
    const second = await adminData.listVehicles();
    expect(second).toHaveLength(5);
    expect(second[0].status).toBe('AVAILABLE');
  });

  it('formats money for the dashboard/list pages through lib formatMoney', async () => {
    const overview = await adminData.overview();
    const vehicles = await adminData.listVehicles();
    // Intl vi-VN currency joins the amount to ₫ with a non-breaking space.
    const nbsp = String.fromCharCode(0xa0);
    expect(formatMoney(overview.revenue)).toBe(`12.400.000${nbsp}₫`);
    expect(formatMoney(vehicles[0].daily_price)).toBe(`600.000${nbsp}₫`);
    expect(formatMoney(vehicles[0].deposit_amount)).toBe(`3.000.000${nbsp}₫`);
    expect(formatMoney(null)).toBe('—');
  });
});
