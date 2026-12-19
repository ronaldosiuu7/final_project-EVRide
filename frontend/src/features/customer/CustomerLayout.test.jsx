// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { routerFuture } from '../../lib/routerFuture.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installTransport, jsonResponse } from '../../lib/test-utils.js';
import { AuthProvider } from '../../lib/auth.jsx';
import { ThemeProvider } from '../../lib/theme.jsx';
import CustomerLayout from './CustomerLayout.jsx';

function LocationProbe() {
  const { pathname } = useLocation();
  return <output data-testid="location-probe">{pathname}</output>;
}

function renderLayout() {
  return render(
    <ThemeProvider>
      <AuthProvider>
        <MemoryRouter future={routerFuture} initialEntries={['/app']}>
          <Routes>
            <Route path="/" element={<div>landing-home</div>} />
            <Route path="/app" element={<CustomerLayout />} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>,
  );
}

let restoreTransport;

beforeAll(() => {
  localStorage.clear();
  restoreTransport = installTransport(async (url) => {
    if (url.includes('/auth/') || url.includes('/users/me')) {
      return jsonResponse(401, { error: { code: 'SESSION_REVOKED', message: 'expired' } });
    }
    if (url.includes('wallet') && !url.includes('transaction')) {
      return jsonResponse(200, { data: { balance: 0 } });
    }
    return jsonResponse(200, { data: [] });
  }).restore;
});

afterAll(() => restoreTransport());

afterEach(() => cleanup());

describe('CustomerLayout topbar brand + bottom nav', () => {
  it('topbar-brand is a real link to / and navigates home on click', async () => {
    const { container } = renderLayout();
    const header = container.querySelector('header.customer-topbar');
    expect(header).not.toBeNull();
    const brand = await within(header).findByRole('link', { name: 'EVRide — về trang chủ' });
    expect(brand.getAttribute('href')).toBe('/');
    expect(brand.classList.contains('customer-topbar-brand')).toBe(true);
    fireEvent.click(brand);
    expect(screen.getByTestId('location-probe').textContent).toBe('/');
    expect(screen.getByText('landing-home')).not.toBeNull();
  });

  it('topbar no longer renders the hamburger menu-toggle button', async () => {
    const { container } = renderLayout();
    const header = container.querySelector('header.customer-topbar');
    await within(header).findByRole('link', { name: 'EVRide — về trang chủ' });
    expect(header.querySelector('.customer-menu-toggle')).toBeNull();
    expect(within(header).queryByRole('button', { name: 'Mở menu' })).toBeNull();
    expect(within(header).queryByRole('button', { name: 'Đóng menu' })).toBeNull();
  });

  it('all five bottom-nav items share the customer-bottom-label class', async () => {
    const { container } = renderLayout();
    await screen.findByRole('navigation', { name: 'Điều hướng chính di động' });
    const labels = container.querySelectorAll('.customer-bottom-nav .customer-bottom-label');
    expect(labels.length).toBe(5);
    expect([...labels].map((node) => node.textContent)).toEqual([
      'Tổng quan',
      'Bản đồ',
      'Thuê xe',
      'Ví',
      'Thêm',
    ]);
    const bareSpans = container.querySelectorAll('.customer-bottom-nav a span:not(.customer-bottom-label), .customer-bottom-nav button span:not(.customer-bottom-label)');
    expect(bareSpans.length).toBe(0);
  });

  it('bottom-nav "Thêm" still opens the mobile drawer (sidebar reachable without topbar toggle)', async () => {
    const { container } = renderLayout();
    await screen.findByRole('navigation', { name: 'Điều hướng chính di động' });
    const moreButton = [...container.querySelectorAll('.customer-bottom-nav button')]
      .find((node) => node.textContent.trim() === 'Thêm');
    expect(moreButton).not.toBeUndefined();
    fireEvent.click(moreButton);
    expect(await screen.findByRole('navigation', { name: 'Điều hướng khách hàng di động' })).not.toBeNull();
  });
});
