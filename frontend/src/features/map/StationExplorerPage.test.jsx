// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { routerFuture } from '../../lib/routerFuture.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const stations = [
  {
    id: 1,
    name: 'Trạm Hồ Gươm',
    address: 'Đinh Tiên Hoàng, Hoàn Kiếm',
    latitude: '21.0285',
    longitude: '105.8542',
    available_vehicle_count: 4,
    available_spaces: 6,
  },
];

vi.mock('./StationMap.jsx', () => ({ default: () => <div data-testid="station-map" /> }));
vi.mock('../catalog/useCatalog.js', () => ({
  useAllStations: () => ({ data: stations, loading: false, error: null }),
  useVehiclesForStation: () => ({ data: [], loading: false, error: null }),
}));
vi.mock('../catalog/vehicleGate.js', () => ({ useVehicleGate: () => vi.fn() }));
vi.mock('../../lib/api.js', () => ({
  api: { searchPlaces: vi.fn(async () => []) },
}));

import StationExplorerPage from './StationExplorerPage.jsx';

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => cleanup());

describe('StationExplorerPage mobile sheet', () => {
  it('toggles the bottom sheet via a real button with aria-expanded/controls', () => {
    render(<MemoryRouter future={routerFuture}><StationExplorerPage /></MemoryRouter>);
    const handle = screen.getByRole('button', { name: /Danh sách trạm/ });
    expect(handle.getAttribute('aria-expanded')).toBe('false');
    const panelId = handle.getAttribute('aria-controls');
    expect(panelId).toBeTruthy();
    expect(document.getElementById(panelId)).not.toBeNull();

    fireEvent.click(handle);
    expect(handle.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(handle);
    expect(handle.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps search and station list rendered and opens the sheet when picking a station', () => {
    render(<MemoryRouter future={routerFuture}><StationExplorerPage /></MemoryRouter>);
    expect(screen.getByRole('combobox', { name: /Tìm trạm/ })).toBeTruthy();
    expect(screen.getByText('Trạm Hồ Gươm')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Trạm Hồ Gươm/ }));

    const handle = screen.getByRole('button', { name: /Danh sách trạm/ });
    expect(handle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('region', { name: 'Chi tiết trạm' })).toBeTruthy();
  });
});
