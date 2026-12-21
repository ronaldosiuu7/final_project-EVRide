// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { routerFuture } from '../../lib/routerFuture.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requestReturnQuote: vi.fn(),
  captureIdentity: vi.fn(() => ({ userId: '1', sessionId: 's-1', epoch: 'e-1' })),
  isSameIdentity: vi.fn(() => true),
  reload: vi.fn(),
  useRentals: vi.fn(),
}));

vi.mock('../../lib/customerResources.js', () => ({
  useRentals: (...args) => mocks.useRentals(...args),
  useWallet: () => ({ data: { balance: '500000.00' }, loading: false, error: null, reload: vi.fn() }),
  useDocuments: () => ({ data: [], loading: false, error: null, reload: vi.fn() }),
  useInvoice: () => ({ data: null, loading: false, error: null, reload: vi.fn() }),
  invalidateForEvent: vi.fn(),
}));

vi.mock('../../lib/api.js', () => ({
  subscribe: () => () => {},
  api: { requestReturnQuote: (...args) => mocks.requestReturnQuote(...args) },
  captureIdentity: (...args) => mocks.captureIdentity(...args),
  isSameIdentity: (...args) => mocks.isSameIdentity(...args),
}));

vi.mock('../catalog/useCatalog.js', () => ({
  useStationById: () => ({ data: { id: 's1', name: 'Trạm nhận', address: '1 Lê Lợi' }, loading: false, error: null, reload: vi.fn() }),
  useVehicleDetail: () => ({ data: { id: 'v1', battery_percent: 80, name: 'Evo', model: 'VF' }, loading: false, error: null, reload: vi.fn() }),
  useStationPage: () => ({
    data: [{ id: 's1', name: 'Trạm A', address: '1 Lê Lợi', available_spaces: 3, available_vehicle_count: 1, latitude: '10.0', longitude: '106.0' }],
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
  useAllStations: () => ({ data: [], loading: false, error: null, reload: vi.fn() }),
  useVehiclesForStation: () => ({ data: [], loading: false, error: null, reload: vi.fn() }),
}));

vi.mock('./useLiveTelemetry.js', () => ({
  useLiveTelemetry: () => ({ gpsPoint: null, currentPosition: [10.0, 106.0], gpsDistanceMeters: null }),
}));

vi.mock('../map/StationMap.jsx', () => ({ default: () => null }));

import RentalsPage from './RentalsPage.jsx';

const RENTAL = {
  id: 'r1',
  status: 'IN_RENT',
  vehicle_id: 'v1',
  pickup_station_id: 's1',
  actual_start_time: '2026-12-17T00:00:00Z',
  first_30_minutes_price_snapshot: '10000.00',
  extra_minute_price_snapshot: '1000.00',
};

const QUOTE = { rental_id: 'r1', return_station_id: 's1', total_amount: '10000.00' };

function renderPage(rental) {
  mocks.useRentals.mockReturnValue({
    data: [rental],
    loading: false,
    error: null,
    meta: {},
    reload: mocks.reload,
  });
  return render(
    <MemoryRouter future={routerFuture}>
      <RentalsPage />
    </MemoryRouter>,
  );
}

async function completeChecklistAndOpenFlow(view) {
  const checkboxes = view.getAllByRole('checkbox');
  checkboxes.forEach((box) => fireEvent.click(box));
  fireEvent.click(view.getByRole('button', { name: /Trả xe tại trạm/ }));
  const confirm = await view.findByRole('button', { name: 'Xác nhận trạm trả & xem báo giá' });
  fireEvent.click(confirm);
  return view.findByRole('button', { name: 'Xem báo giá trả xe' });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isSameIdentity.mockReturnValue(true);
});

afterEach(() => cleanup());

describe('RentalsPage return flow', () => {
  it('keeps checklist and confirmation gating in the page and reloads rentals after a quote', async () => {
    mocks.requestReturnQuote.mockResolvedValueOnce({ data: QUOTE });
    const view = renderPage(RENTAL);

    fireEvent.click(view.getByRole('button', { name: /Trả xe tại trạm/ }));
    const confirm = await view.findByRole('button', { name: 'Xác nhận trạm trả & xem báo giá' });
    expect(confirm.disabled).toBe(true);

    const checkboxes = view.getAllByRole('checkbox');
    checkboxes.forEach((box) => fireEvent.click(box));
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);

    fireEvent.click(await view.findByRole('button', { name: 'Xem báo giá trả xe' }));
    expect(await view.findByText('Báo giá từ máy chủ')).toBeTruthy();
    expect(mocks.requestReturnQuote).toHaveBeenCalledWith('r1', { return_station_id: 's1' });
    expect(mocks.reload).toHaveBeenCalled();
  });

  it('resets checklist, dialog and quote when the rental status changes', async () => {
    mocks.requestReturnQuote.mockResolvedValueOnce({ data: QUOTE });
    const view = renderPage(RENTAL);
    const quoteButton = await completeChecklistAndOpenFlow(view);
    fireEvent.click(quoteButton);
    expect(await view.findByText('Báo giá từ máy chủ')).toBeTruthy();

    mocks.useRentals.mockReturnValue({
      data: [{ ...RENTAL, status: 'RETURN_PENDING' }],
      loading: false,
      error: null,
      meta: {},
      reload: mocks.reload,
    });
    view.rerender(
      <MemoryRouter future={routerFuture}>
        <RentalsPage />
      </MemoryRouter>,
    );
    expect(view.queryByText('Báo giá từ máy chủ')).toBeNull();
    expect(view.queryByRole('checkbox')).toBeNull();

    mocks.useRentals.mockReturnValue({
      data: [RENTAL],
      loading: false,
      error: null,
      meta: {},
      reload: mocks.reload,
    });
    view.rerender(
      <MemoryRouter future={routerFuture}>
        <RentalsPage />
      </MemoryRouter>,
    );
    expect(view.getAllByRole('checkbox').every((box) => !box.checked)).toBe(true);
    expect(view.queryByText('Báo giá từ máy chủ')).toBeNull();
  });
});
