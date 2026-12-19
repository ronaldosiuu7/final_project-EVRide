// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { installTransport, jsonResponse, renderWithAuth } from '../../lib/test-utils.js';
import AdminDashboard from './AdminDashboard.jsx';

let transport;
afterEach(() => {
  cleanup();
  transport.restore();
});

it('links to filtered rentals and distinguishes an unavailable queue from an empty one', async () => {
  transport = installTransport((url) => {
    if (url.includes('/wallet-topup-requests')) {
      return jsonResponse(503, { error: { code: 'SERVICE_UNAVAILABLE' } });
    }
    return jsonResponse(200, { data: [], meta: { total: 0 } });
  });
  renderWithAuth(<AdminDashboard />, { route: '/admin' });

  const tasks = within(screen.getByLabelText('Tác vụ vận hành nhanh'));
  expect(tasks.getByRole('link', { name: /chờ bàn giao/ }).getAttribute('href')).toBe('/admin/rentals?status=RESERVED');
  expect(tasks.getByRole('link', { name: /chờ quyết toán/ }).getAttribute('href')).toBe('/admin/rentals?status=RETURN_PENDING');
  expect(await within(tasks.getByRole('link', { name: /Duyệt nạp/ })).findByText('—')).toBeTruthy();
  expect(await within(tasks.getByRole('link', { name: /Kiểm tra chuyến/ })).findByText('0')).toBeTruthy();
  const topups = transport.calls.find(({ url }) => url.includes('/wallet-topup-requests'));
  expect(new URL(topups.url, 'https://evride.test').searchParams.get('status')).toBe('PENDING');
});

it('shows the server total for active stations beyond the first page', async () => {
  transport = installTransport((url) => {
    if (url.includes('/admin/stations')) {
      return jsonResponse(200, { data: [{ id: 1, status: 'ACTIVE', available_spaces: 2 }], meta: { total: 123 } });
    }
    return jsonResponse(200, { data: [], meta: { total: 0 } });
  });
  renderWithAuth(<AdminDashboard />, { route: '/admin' });

  expect(await screen.findByText('123')).toBeTruthy();
  const stations = transport.calls.find(({ url }) => url.includes('/admin/stations'));
  expect(new URL(stations.url, 'https://evride.test').searchParams.get('status')).toBe('ACTIVE');
});
