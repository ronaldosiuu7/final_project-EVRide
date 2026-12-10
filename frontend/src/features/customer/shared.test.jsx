// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HISTORY_RENTALS_PAGE_SIZE,
  HoldCountdown,
  InvoiceSummary,
  SUPPORT_TICKETS_PAGE_SIZE,
  WALLET_TRANSACTIONS_PAGE_SIZE,
} from './shared.jsx';

const futureIso = (msFromNow) => new Date(Date.now() + msFromNow).toISOString();

describe('per-list PAGE_SIZE constants', () => {
  it('pins each list at 10 today (independently changeable per list)', () => {
    expect(WALLET_TRANSACTIONS_PAGE_SIZE).toBe(10);
    expect(HISTORY_RENTALS_PAGE_SIZE).toBe(10);
    expect(SUPPORT_TICKETS_PAGE_SIZE).toBe(10);
  });
});

describe('HoldCountdown variants', () => {
  afterEach(() => cleanup());

  it('card variant hides without a valid hold and shows the label with one', () => {
    const { container, rerender } = render(<HoldCountdown expiresAt={null} onExpired={vi.fn()} />);
    expect(container.querySelector('.dash-countdown')).toBeNull();

    rerender(<HoldCountdown expiresAt={futureIso(10 * 60 * 1000)} onExpired={vi.fn()} />);
    expect(container.querySelector('.dash-countdown')).toBeTruthy();
    expect(screen.getByText('Thời gian giữ xe còn lại')).toBeTruthy();
    expect(screen.getByRole('timer').textContent).toMatch(/^\d{2}:\d{2}$/);
  });

  it('timer variant always renders and falls back to an em dash without a valid hold', () => {
    const { container, rerender } = render(<HoldCountdown variant="timer" expiresAt={null} onExpired={vi.fn()} />);
    expect(container.querySelector('.rent-hold-timer')).toBeTruthy();
    expect(screen.getByRole('timer').textContent).toBe('—');

    rerender(<HoldCountdown variant="timer" expiresAt={futureIso(10 * 60 * 1000)} onExpired={vi.fn()} />);
    expect(screen.getByRole('timer').textContent).toMatch(/^\d{2}:\d{2}$/);
  });

  it('chip variant is a bare timer strong (no wrapper, no aria-live), hidden without a label', () => {
    const { container, rerender } = render(<HoldCountdown variant="chip" expiresAt={null} onExpired={vi.fn()} />);
    expect(container.querySelector('strong')).toBeNull();

    rerender(<HoldCountdown variant="chip" expiresAt={futureIso(10 * 60 * 1000)} onExpired={vi.fn()} />);
    const timer = screen.getByRole('timer');
    expect(timer.tagName).toBe('STRONG');
    expect(timer.getAttribute('aria-live')).toBeNull();
    expect(container.querySelector('.dash-countdown')).toBeNull();
    expect(container.querySelector('.rent-hold-timer')).toBeNull();
  });
});

describe('InvoiceSummary', () => {
  afterEach(() => cleanup());

  const invoice = { id: 'inv-1', total_amount: 45000, status: 'PAID', created_at: '2026-12-10T10:00:00.000Z' };

  it('rentals variant shows every line item, or the not-issued fallback without an invoice', () => {
    const { container, rerender } = render(<InvoiceSummary invoice={invoice} />);
    expect(container.querySelector('.rent-invoice')).toBeTruthy();
    expect(screen.getByText('Hóa đơn hoàn tất')).toBeTruthy();
    expect(screen.getByText(/Mã hóa đơn:/)).toBeTruthy();
    expect(screen.getByText('inv-1')).toBeTruthy();
    expect(screen.getByText(/Tổng thanh toán:/)).toBeTruthy();
    expect(screen.getByText(/Trạng thái: PAID/)).toBeTruthy();
    expect(screen.getByText(/Ngày lập:/)).toBeTruthy();

    rerender(<InvoiceSummary invoice={null} />);
    expect(screen.getByText('Hóa đơn chưa được phát hành. Vui lòng thử lại sau khi nhân viên quyết toán.')).toBeTruthy();
    expect(screen.queryByText(/Mã hóa đơn:/)).toBeNull();
  });

  it('rentals variant renders page-owned children (actions) after the summary', () => {
    render(<InvoiceSummary invoice={invoice}><button type="button">Đánh giá chuyến đi</button></InvoiceSummary>);
    expect(screen.getByRole('button', { name: 'Đánh giá chuyến đi' })).toBeTruthy();
  });

  it('history variant is the compact card and hides entirely without an invoice', () => {
    const { container, rerender } = render(<InvoiceSummary invoice={invoice} variant="history" />);
    expect(container.querySelector('.hist-card')).toBeTruthy();
    expect(screen.getByText('Hóa đơn')).toBeTruthy();
    expect(screen.getByText(/Mã:/)).toBeTruthy();
    expect(screen.getByText(/Tổng thanh toán:/)).toBeTruthy();
    expect(screen.getByText(/Lập lúc/)).toBeTruthy();

    rerender(<InvoiceSummary invoice={null} variant="history" />);
    expect(container.querySelector('.hist-card')).toBeNull();
  });
});
