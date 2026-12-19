// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { routerFuture } from '../../lib/routerFuture.js';
import {
  HISTORY_RENTALS_PAGE_SIZE,
  HoldCountdown,
  InvoiceSummary,
  KpiRow,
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

describe('KpiRow', () => {
  afterEach(() => cleanup());

  const renderRow = (ui) => render(<MemoryRouter future={routerFuture}>{ui}</MemoryRouter>);

  it('renders label/value/detail, Link cards from href, plain divs without, and the row aria-label', () => {
    const { container } = renderRow(
      <KpiRow
        ariaLabel="Chỉ số cá nhân"
        className="ev-stagger"
        items={[
          { label: 'Số dư ví', value: '100.000 đ', detail: 'ACTIVE', href: '/app/wallet', modifier: 'balance', spotlight: true },
          { label: 'Ưu đãi', value: 0 },
        ]}
      />,
    );
    const row = container.querySelector('.dash-kpis');
    expect(row.getAttribute('aria-label')).toBe('Chỉ số cá nhân');
    expect(row.classList.contains('ev-stagger')).toBe(true);

    const link = screen.getByRole('link', { name: /Số dư ví/ });
    expect(link.getAttribute('href')).toBe('/app/wallet');
    expect(link.classList.contains('dash-kpi--balance')).toBe(true);
    expect(link.classList.contains('ev-spotlight')).toBe(true);
    expect(link.querySelector('strong').textContent).toBe('100.000 đ');
    expect(link.querySelector('small').textContent).toBe('ACTIVE');

    const plain = [...container.querySelectorAll('.dash-kpi')].find((el) => el.textContent.includes('Ưu đãi'));
    expect(plain.tagName).toBe('DIV');
    expect(plain.querySelector('.dash-kpi-label').textContent).toBe('Ưu đãi');
    expect(plain.querySelector('strong').textContent).toBe('0');
    expect(plain.querySelector('small')).toBeNull(); // no detail -> no <small>
    expect(plain.classList.contains('ev-spotlight')).toBe(false);
  });

  it('maps the kyc modifier and adds is-verified only when verified', () => {
    const { container, rerender } = renderRow(
      <KpiRow items={[{ label: 'Giấy tờ KYC', value: 'Đã duyệt', modifier: 'kyc', verified: true, href: '/app/profile?tab=documents' }]} />,
    );
    let card = container.querySelector('.dash-kpi');
    expect(card.classList.contains('dash-kpi--kyc')).toBe(true);
    expect(card.classList.contains('is-verified')).toBe(true);

    rerender(
      <MemoryRouter future={routerFuture}>
        <KpiRow items={[{ label: 'Giấy tờ KYC', value: 'Chưa có', modifier: 'kyc', href: '/app/profile?tab=documents' }]} />
      </MemoryRouter>,
    );
    card = container.querySelector('.dash-kpi');
    expect(card.classList.contains('dash-kpi--kyc')).toBe(true);
    expect(card.classList.contains('is-verified')).toBe(false);
  });

  it('skeleton variant renders count aria-hidden placeholder cards with no labels', () => {
    const { container } = renderRow(<KpiRow skeleton count={3} ariaLabel="ignored" />);
    const row = container.querySelector('.dash-kpis');
    expect(row.getAttribute('aria-hidden')).toBe('true');
    expect(row.getAttribute('aria-label')).toBeNull();
    const cards = row.querySelectorAll('.dash-kpi');
    expect(cards.length).toBe(3);
    cards.forEach((card) => {
      expect(card.querySelector('.skeleton-line.short')).toBeTruthy();
      expect(card.querySelector('.dash-kpi-label')).toBeNull();
    });
    expect(container.querySelectorAll('a')).toHaveLength(0);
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
    expect(screen.getByText(/Trạng thái: Đã thanh toán/)).toBeTruthy();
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
