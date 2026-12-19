// @vitest-environment jsdom
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { routerFuture } from '../../lib/routerFuture.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rentalsState = { current: null };

vi.mock('../../lib/customerResources.js', () => ({
  useRentals: () => rentalsState.current,
  useWallet: () => ({ data: { balance: 100000, status: 'ACTIVE' }, loading: false, error: null, meta: undefined, reload: vi.fn() }),
  useDocuments: () => ({ data: [{ verified_status: 'VERIFIED' }], loading: false, error: null, meta: undefined, reload: vi.fn() }),
  invalidateRentals: vi.fn(),
  invalidateWallet: vi.fn(),
  invalidateDocuments: vi.fn(),
}));

const mocks = vi.hoisted(() => ({
  vehicle: vi.fn(async () => ({ id: 'v9', battery_percent: 86 })),
}));

vi.mock('../catalog/useCatalog.js', () => ({
  useVehicleNameMap: () => ({ data: {}, loading: false, error: null, meta: undefined, reload: vi.fn() }),
  useResolvedStationNames: () => ({ data: {}, loading: false, error: null, meta: undefined, reload: vi.fn() }),
  useStationById: () => ({ data: { id: 's1', name: 'Trạm A', address: '1 Lê Lợi' }, loading: false, error: null, meta: undefined, reload: vi.fn() }),
  useVehicleDetail: (id) => {
    mocks.vehicle(id, { signal: new AbortController().signal });
    return { data: { id: 'v9', battery_percent: 86 }, loading: false, error: null, meta: undefined, reload: vi.fn() };
  },
}));

vi.mock('../catalog/stationCatalog.js', () => ({
  directionsUrlForStation: () => 'https://maps.example/station',
}));

vi.mock('../../lib/api.js', () => ({
  api: {
    vehicle: mocks.vehicle,
    promotions: vi.fn(async () => ({ data: [], meta: {} })),
  },
}));

import { CustomerOverview } from './OverviewPage.jsx';
import { api } from '../../lib/api.js';

function settled(data, meta) {
  return { data, loading: false, error: null, meta, reload: vi.fn() };
}

function renderOverview() {
  return render(
    <MemoryRouter future={routerFuture}>
      <CustomerOverview />
    </MemoryRouter>,
  );
}

describe('CustomerOverview active-rental hero', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders a RESERVED hero without crashing (regression: undefined allVehicles)', async () => {
    rentalsState.current = settled(
      [{
        id: 'r1', status: 'RESERVED', vehicle_id: 'v9', vehicle_name: 'VF e34',
        pickup_station_id: 's1',
        expires_at: new Date(Date.now() + 10 * 60000).toISOString(),
      }],
      { total: 1 },
    );

    renderOverview();

    await waitFor(() => expect(screen.getByText('VF e34')).toBeTruthy());
    expect(api.vehicle).toHaveBeenCalledWith('v9', expect.objectContaining({ signal: expect.anything() }));
  });

  it('shows the shared battery meter while rolling', async () => {
    rentalsState.current = settled(
      [{
        id: 'r2', status: 'IN_RENT', vehicle_id: 'v9', vehicle_name: 'VF e34',
        pickup_station_id: 's1', actual_start_time: new Date(Date.now() - 60000).toISOString(),
      }],
      { total: 1 },
    );

    renderOverview();

    await waitFor(() => expect(screen.getByText('86%')).toBeTruthy());
  });

  it('labels the IN_RENT primary action accurately instead of promising a remote lock', async () => {
    api.promotions.mockReturnValueOnce(new Promise(() => {}));
    rentalsState.current = settled(
      [{
        id: 'r3', status: 'IN_RENT', vehicle_id: 'v9', vehicle_name: 'VF e34',
        pickup_station_id: 's1', actual_start_time: new Date(Date.now() - 60000).toISOString(),
      }],
      { total: 1 },
    );

    const { container } = renderOverview();

    await waitFor(() => expect(container.querySelector('.dash-hero-actions')).toBeTruthy());
    const action = container.querySelector('a[title="Mở chuyến đi để xem thông tin và trả xe"]');
    expect(action).toBeTruthy();
    expect(action.getAttribute('href')).toBe('/app/rentals');
    expect(action.textContent).toContain('Xem chuyến đi');
    expect(container.textContent).not.toContain('Tạm khóa xe');
  });
});
