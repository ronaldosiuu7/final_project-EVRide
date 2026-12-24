// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { routerFuture } from '../lib/routerFuture.js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installTransport, jsonResponse } from '../lib/test-utils.js';
import { AuthProvider } from '../lib/auth.jsx';
import { ThemeProvider } from '../lib/theme.jsx';
import AdminLayout from './AdminLayout.jsx';

function LocationProbe() {
  const { pathname } = useLocation();
  return <output data-testid="location-probe">{pathname}</output>;
}

function renderLayout() {
  return render(
    <ThemeProvider>
      <AuthProvider>
        <MemoryRouter future={routerFuture} initialEntries={['/admin']}>
          <Routes>
            <Route path="/" element={<div>landing-home</div>} />
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<div>admin-home</div>} />
            </Route>
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>,
  );
}

let restoreTransport;

beforeAll(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  localStorage.clear();
  restoreTransport = installTransport(async (url) => {
    if (url.includes('/auth/') || url.includes('/users/me')) {
      return jsonResponse(401, { error: { code: 'SESSION_REVOKED', message: 'expired' } });
    }
    return jsonResponse(200, { data: [] });
  }).restore;
});

afterAll(() => {
  window.scrollTo.mockRestore();
  restoreTransport();
});

afterEach(() => cleanup());

describe('AdminLayout header brand + menu toggle', () => {
  it('header brand is a real link to / and navigates home on click', async () => {
    const { container } = renderLayout();
    const header = container.querySelector('header.admin-header');
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
    expect(header).not.toBeNull();
    const brand = await within(header).findByRole('link', { name: 'EVRide — về trang chủ' });
    expect(brand.getAttribute('href')).toBe('/');
    expect(brand.classList.contains('admin-header-brand')).toBe(true);
    const mark = brand.querySelector('.admin-brand-mark');
    expect(mark).not.toBeNull();
    expect(mark.querySelector('svg')).not.toBeNull();
    fireEvent.click(brand);
    expect(screen.getByTestId('location-probe').textContent).toBe('/');
    expect(screen.getByText('landing-home')).not.toBeNull();
  });

  it('brand sits before the menu toggle, which still opens the sidebar', async () => {
    const { container } = renderLayout();
    const header = container.querySelector('header.admin-header');
    const brand = await within(header).findByRole('link', { name: 'EVRide — về trang chủ' });
    const toggle = within(header).getByRole('button', { name: 'Mở menu điều hướng' });
    expect(brand.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const sidebar = container.querySelector('#admin-sidebar');
    expect(sidebar.classList.contains('open')).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(sidebar.classList.contains('open')).toBe(true);
    const opened = within(header).getByRole('button', { name: 'Đóng menu điều hướng' });
    expect(opened.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(opened);
    expect(sidebar.classList.contains('open')).toBe(false);
  });
});
