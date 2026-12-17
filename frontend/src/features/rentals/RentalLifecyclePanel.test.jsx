// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api.js';
import { installTransport, jsonResponse, makeGrant, makeUser, renderWithAuth } from '../../lib/test-utils.js';
import { ToastProvider } from '../../components/ui';
import RentalLifecyclePanel from './RentalLifecyclePanel.jsx';

const MSG = 'Phiên đăng nhập đã thay đổi. Vui lòng thử lại.';
const STATIONS = [{ id: '1', name: 'Trạm A', status: 'ACTIVE', capacity: 10, available_spaces: 5 }];
const QUOTE = {
  id: 'q1', quote_token: 'qt-1', quote_expires_at: new Date(Date.now() + 600000).toISOString(),
  elapsed_seconds: 3600, rental_fee: 100000, promotion_code: null, discount_amount: 0,
  total_amount: 100000, deposit_held: 500000, deposit_applied: 100000, additional_payment: 0, deposit_refund: 400000,
};
const reserved = { id: '7', status: 'RESERVED', pickup_station_id: '1', deposit_amount_snapshot: 500000, expires_at: new Date(Date.now() + 600000).toISOString() };
const returnPending = { id: '7', status: 'RETURN_PENDING', pickup_station_id: '1', actual_return_station_id: '1', return_initiated_at: new Date().toISOString() };

const stats = { pickup: 0, quote: 0, settle: 0 };
let gatePickup = null;
let gateQuote = null;
let gateSettle = null;
let currentUser = makeUser({ id: '1' });

function handler(url, init) {
  if (url.includes('/auth/login')) {
    let email = '';
    try { email = JSON.parse(init?.body || '{}').email || ''; } catch { /* A */ }
    currentUser = email.includes('b@') ? makeUser({ id: '2' }) : makeUser({ id: '1' });
    return jsonResponse(200, { data: makeGrant(currentUser) });
  }
  if (url.includes('/auth/refresh')) return jsonResponse(200, { data: makeGrant(currentUser) });
  if (url.includes('/rentals/7/pickup')) { stats.pickup += 1; return gatePickup || jsonResponse(200, { data: { id: '7', status: 'IN_RENT' } }); }
  if (url.includes('/rentals/7/return-quote')) { stats.quote += 1; return gateQuote || jsonResponse(200, { data: QUOTE }); }
  if (url.includes('/rentals/7/return')) { stats.settle += 1; return gateSettle || jsonResponse(200, { data: { id: '7', status: 'COMPLETED' } }); }
  if (url.includes('/users/me')) return jsonResponse(200, { data: currentUser });
  return jsonResponse(200, { data: null });
}

let restoreTransport;
beforeAll(async () => {
  localStorage.clear();
  restoreTransport = installTransport(handler).restore;
  await api.login({ email: 'a@b.c', password: 'secret' });
});
afterAll(() => restoreTransport());
afterEach(() => {
  cleanup();
  gatePickup = null; gateQuote = null; gateSettle = null;
  stats.pickup = 0; stats.quote = 0; stats.settle = 0;
});

async function loginAs(email) { await api.login({ email, password: 'secret' }); }

function renderPanel(rental) {
  const onUpdated = vi.fn();
  const view = renderWithAuth(
    <ToastProvider><RentalLifecyclePanel rental={rental} stations={STATIONS} onUpdated={onUpdated} /></ToastProvider>,
  );
  return { ...view, onUpdated };
}

describe('RentalLifecyclePanel identity guards', () => {
  it('happy path: pickup toasts and calls onUpdated once', async () => {
    await loginAs('a@b.c');
    const { onUpdated } = renderPanel(reserved);
    fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận bàn giao & Thu cọc' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận bàn giao', exact: true }));
    await waitFor(() => expect(onUpdated).toHaveBeenCalledTimes(1));
    expect(screen.getByText(/Đã bàn giao nhận xe/)).toBeTruthy();
  });

  it('B1: pickup resolving after an identity switch fires no toast/onUpdated, only the session message', async () => {
    await loginAs('a@b.c');
    let resolveGate;
    gatePickup = new Promise((resolve) => { resolveGate = () => resolve(jsonResponse(200, { data: { id: '7' } })); });
    const { onUpdated } = renderPanel(reserved);
    fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận bàn giao & Thu cọc' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận bàn giao', exact: true }));
    await waitFor(() => expect(stats.pickup).toBe(1));

    await loginAs('b@b.c');
    resolveGate();

    await waitFor(() => expect(screen.getByText(MSG)).toBeTruthy());
    expect(onUpdated).not.toHaveBeenCalled();
    expect(screen.queryByText(/Đã bàn giao nhận xe/)).toBeNull();
  });

  it('B1: quote resolving after an identity switch is never applied', async () => {
    await loginAs('a@b.c');
    let resolveGate;
    gateQuote = new Promise((resolve) => { resolveGate = () => resolve(jsonResponse(200, { data: QUOTE })); });
    renderPanel(returnPending);
    fireEvent.click(await screen.findByRole('button', { name: 'Tạo báo giá 10 phút' }));
    await waitFor(() => expect(stats.quote).toBe(1));

    await loginAs('b@b.c');
    resolveGate();

    await waitFor(() => expect(screen.getByText(MSG)).toBeTruthy());
    expect(screen.queryByText(/Chi tiết báo giá/)).toBeNull();
    expect(screen.queryByText(/Đã tạo báo giá trả xe/)).toBeNull();
  });

  it('B1: stale settle error after an identity switch does not sync/toast stale or call onUpdated', async () => {
    await loginAs('a@b.c');
    const { onUpdated } = renderPanel(returnPending);
    fireEvent.click(await screen.findByRole('button', { name: 'Tạo báo giá 10 phút' }));
    await screen.findByText(/Chi tiết báo giá/);

    let resolveGate;
    gateSettle = new Promise((resolve) => {
      resolveGate = () => resolve(jsonResponse(409, { error: { code: 'INVALID_RENTAL_STATE', message: 'stale' } }));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Quyết toán & Hoàn tất chuyến' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận quyết toán', exact: true }));
    await waitFor(() => expect(stats.settle).toBe(1));

    await loginAs('b@b.c');
    resolveGate();

    await waitFor(() => expect(screen.getByText(MSG)).toBeTruthy());
    expect(onUpdated).not.toHaveBeenCalled();
    expect(screen.queryByText(/Trạng thái chuyến thuê vừa thay đổi/)).toBeNull();
    expect(screen.queryByText(/Đã quyết toán xong/)).toBeNull();
  });
});
