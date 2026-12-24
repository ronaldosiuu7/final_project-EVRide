// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  useWalletTransactions: vi.fn(),
  useWalletSummary: vi.fn(),
  useMyTopups: vi.fn(),
  invalidateForEvent: vi.fn(),
  topUpWallet: vi.fn(),
  promotions: vi.fn(async () => ({ data: [], meta: {} })),
  captureIdentity: vi.fn(() => ({ userId: '1' })),
  isSameIdentity: vi.fn(() => true),
}));

vi.mock('../../lib/customerResources.js', () => ({
  useWallet: () => ({
    data: { id: '5', balance: '50000.00', status: 'ACTIVE' },
    loading: false,
    error: null,
    meta: undefined,
    reload: vi.fn(),
  }),
  useWalletSummary: (...args) => mocks.useWalletSummary(...args),
  useMyTopups: (...args) => mocks.useMyTopups(...args),
  useWalletTransactions: (...args) => mocks.useWalletTransactions(...args),
  invalidateForEvent: (...args) => mocks.invalidateForEvent(...args),
}));

vi.mock('../../lib/api.js', () => ({
  api: {
    promotions: (...args) => mocks.promotions(...args),
    topUpWallet: (...args) => mocks.topUpWallet(...args),
  },
  captureIdentity: (...args) => mocks.captureIdentity(...args),
  isSameIdentity: (...args) => mocks.isSameIdentity(...args),
}));

import WalletPage from './WalletPage.jsx';

function txQuery({ data = [], total = 0 } = {}) {
  return { data, loading: false, error: null, meta: { total }, reload: vi.fn() };
}

function lastTxParams() {
  return mocks.useWalletTransactions.mock.calls.at(-1)?.[0];
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.useWalletTransactions.mockReturnValue(txQuery());
  mocks.useWalletSummary.mockReturnValue({
    data: {
      topped_up_this_month: '200000.00',
      spent_this_month: '45000.00',
      pending_topup_count: 0,
      pending_topup_amount: '0.00',
    },
    loading: false,
    error: null,
    reload: vi.fn(),
  });
  mocks.useMyTopups.mockReturnValue({ data: [], loading: false, error: null, reload: vi.fn() });
  mocks.isSameIdentity.mockReturnValue(true);
});

afterEach(() => cleanup());

describe('WalletPage top-up request', () => {
  it('explains the pending limit without treating the request as submitted', async () => {
    mocks.topUpWallet.mockRejectedValueOnce({ status: 409, code: 'TOPUP_PENDING_LIMIT_EXCEEDED' });
    render(<WalletPage />);
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu nạp/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('giới hạn yêu cầu nạp tiền đang chờ duyệt');
    expect(mocks.invalidateForEvent).not.toHaveBeenCalled();
  });

  it('shows a pending staff approval notice using the response amount, not an instant top-up', async () => {
    mocks.topUpWallet.mockResolvedValue({
      id: '12',
      amount: '150000.00',
      status: 'PENDING',
      payment_mode: 'DEMO',
    });

    render(<WalletPage />);

    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu nạp/ }));

    const alert = await screen.findByRole('status');
    await waitFor(() => expect(mocks.topUpWallet).toHaveBeenCalledWith(
      { amount: '100000.00' },
      { scope: 'topup:me' },
    ));
    expect(alert.textContent).toContain('150.000');
    expect(alert.textContent).not.toContain('100.000');
    expect(alert.textContent).toMatch(/chờ nhân viên xác nhận/i);
    expect(alert.textContent).not.toMatch(/Đã nạp/);
    expect(alert.classList.contains('is-success')).toBe(false);
    expect(alert.classList.contains('is-pending')).toBe(true);
    expect(mocks.invalidateForEvent).toHaveBeenCalledWith('wallet-topped-up');
  });
});

describe('WalletPage transaction filters', () => {
  it('sends type and status filters to the server and resets to page 1 on filter changes', () => {
    mocks.useWalletTransactions.mockReturnValue(txQuery({ data: [], total: 25 }));

    render(<WalletPage />);

    expect(screen.getByText(/Trang 1 \/ 3/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sau' }));
    expect(lastTxParams()).toEqual({ type: undefined, status: undefined, page: 2, page_size: 10 });

    fireEvent.change(screen.getByLabelText('Lọc theo trạng thái giao dịch'), { target: { value: 'SUCCESS' } });
    expect(lastTxParams()).toEqual({ type: undefined, status: 'SUCCESS', page: 1, page_size: 10 });

    fireEvent.click(screen.getByRole('button', { name: 'Nạp tiền' }));
    expect(lastTxParams()).toEqual({ type: 'TOPUP', status: 'SUCCESS', page: 1, page_size: 10 });

    expect(screen.getByRole('option', { name: 'Thành công' })).toBeTruthy();
    expect(screen.getByLabelText('Tìm kiếm giao dịch trong trang hiện tại')).toBeTruthy();
  });

  it('keeps client-side search over the loaded page alongside server filters', () => {
    mocks.useWalletTransactions.mockReturnValue(txQuery({
      data: [
        {
          id: '88', type: 'TOPUP', status: 'SUCCESS', amount: '150000.00',
          balance_after: '200000.00', created_at: '2026-11-25T10:35:00Z',
        },
        {
          id: '89', type: 'RENTAL_PAYMENT', status: 'FAILED', amount: '20000.00',
          balance_after: '180000.00', created_at: '2026-11-25T10:40:00Z',
        },
      ],
      total: 2,
    }));

    render(<WalletPage />);

    expect(screen.getByText('88')).toBeTruthy();
    expect(screen.getByText('89')).toBeTruthy();
    expect([...screen.getByText('88').closest('tr').querySelectorAll('td')].map((td) => td.dataset.label))
      .toEqual(['Mã giao dịch', 'Nội dung', 'Thời gian', 'Số tiền', 'Trạng thái']);

    fireEvent.change(screen.getByLabelText('Tìm kiếm giao dịch trong trang hiện tại'), { target: { value: 'Thanh toán' } });
    expect(screen.queryByText('88')).toBeNull();
    expect(screen.getByText('89')).toBeTruthy();
  });

  it('enforces 10.000 đ minimum top-up, renders summary KPIs, and shows pending top-ups in queue and PENDING filter', async () => {
    mocks.useMyTopups.mockReturnValue({
      data: [{ id: '44', amount: '75000.00', status: 'PENDING', created_at: '2026-12-10T09:00:00Z' }],
      loading: false,
      error: null,
      reload: vi.fn(),
    });
    render(<WalletPage />);

    expect(screen.getByText('Đã nạp tháng này').closest('.dash-kpi').textContent).toContain('200.000');
    expect(screen.getByText('Đã chi tiêu').closest('.dash-kpi').textContent).toContain('45.000');
    expect(screen.getByText('#44')).toBeTruthy();
    expect(screen.getByText('Yêu cầu nạp tiền đang chờ duyệt')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Nhập số tiền khác'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu nạp/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('10.000');
    expect(mocks.topUpWallet).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Lọc theo trạng thái giao dịch'), { target: { value: 'PENDING' } });
    expect(screen.getByText(/Các giao dịch ví chỉ ghi nhận sau khi được duyệt/)).toBeTruthy();
  });
});
