// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { routerFuture } from '../../lib/routerFuture.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api } from '../../lib/api.js';
import { installTransport, jsonResponse, makeGrant, makeUser } from '../../lib/test-utils.js';
import { AuthProvider } from '../../lib/auth.jsx';
import { ThemeProvider } from '../../lib/theme.jsx';
import Navbar from './Navbar.jsx';

let currentUser = null;

function LocationProbe() {
  const { pathname } = useLocation();
  return <output data-testid="location-probe">{pathname}</output>;
}

function renderNavbar(initialSearch) {
  return render(
    <ThemeProvider>
      <AuthProvider>
        <MemoryRouter future={routerFuture} initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<Navbar initialSearch={initialSearch} />} />
            <Route path="/app" element={<div>customer-home</div>} />
            <Route path="/admin" element={<div>admin-home</div>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>,
  );
}

async function renderAs(role) {
  currentUser = makeUser({ id: '1', name: 'Nguyen An', email: 'an@evride.example.com', role });
  await api.login({ email: currentUser.email, password: 'secret' });
  renderNavbar();
  return screen.findByRole('link', { name: 'An' });
}

let restoreTransport;

beforeAll(() => {
  localStorage.clear();
  restoreTransport = installTransport(async (url) => {
    if (url.includes('/auth/login') || url.includes('/auth/refresh')) {
      return currentUser
        ? jsonResponse(200, { data: makeGrant(currentUser) })
        : jsonResponse(401, { error: { code: 'SESSION_REVOKED', message: 'expired' } });
    }
    if (url.includes('/users/me')) {
      return currentUser
        ? jsonResponse(200, { data: currentUser })
        : jsonResponse(401, { error: { code: 'SESSION_REVOKED', message: 'expired' } });
    }
    return jsonResponse(200, { data: null });
  }).restore;
});

afterAll(() => restoreTransport());

beforeEach(async () => {
  currentUser = null;
  localStorage.clear();
  await api.logout();
});

afterEach(() => cleanup());

it('shows the initial catalog query in both search boxes and clears them together', () => {
  const { container } = renderNavbar('Hoàn Kiếm');
  const inputs = container.querySelectorAll('input[type="search"]');
  expect(Array.from(inputs, input => input.value)).toEqual(['Hoàn Kiếm', 'Hoàn Kiếm']);
  fireEvent.change(inputs[0], { target: { value: '' } });
  expect(Array.from(inputs, input => input.value)).toEqual(['', '']);
});

it('marks the current section as the user scrolls between headings', async () => {
  const headings = document.createElement('div');
  headings.innerHTML = '<h2 id="stations"></h2><h2 id="vehicles"></h2>';
  document.body.append(headings);
  try {
    let vehicleTop = window.innerHeight;
    headings.lastChild.getBoundingClientRect = () => ({ top: vehicleTop });
    const { container } = renderNavbar();
    const current = () => container.querySelector('.nav-links [aria-current="location"]')?.hash;
    expect(current()).toBe('#stations');
    vehicleTop = 100;
    fireEvent.scroll(window);
    await waitFor(() => expect(current()).toBe('#vehicles'));
  } finally {
    headings.remove();
  }
});

describe('Navbar AccountChip', () => {
  it('MANAGER chip links to /admin and navigates on click', async () => {
    const chip = await renderAs('MANAGER');
    expect(chip.getAttribute('href')).toBe('/admin');
    fireEvent.click(chip);
    expect(screen.getByTestId('location-probe').textContent).toBe('/admin');
    expect(screen.getByText('admin-home')).not.toBeNull();
  });

  it('STAFF chip links to /admin and navigates on click', async () => {
    const chip = await renderAs('STAFF');
    expect(chip.getAttribute('href')).toBe('/admin');
    fireEvent.click(chip);
    expect(screen.getByTestId('location-probe').textContent).toBe('/admin');
  });

  it('CUSTOMER chip links to /app and navigates on click', async () => {
    const chip = await renderAs('CUSTOMER');
    expect(chip.getAttribute('href')).toBe('/app');
    fireEvent.click(chip);
    expect(screen.getByTestId('location-probe').textContent).toBe('/app');
    expect(screen.getByText('customer-home')).not.toBeNull();
  });

  it('MANAGER chip activates on Space key (button-like) without a click', async () => {
    const chip = await renderAs('MANAGER');
    fireEvent.keyDown(chip, { key: ' ' });
    expect(screen.getByTestId('location-probe').textContent).toBe('/admin');
  });

  it('guest sees the login button and no account chip', async () => {
    const { container } = renderNavbar();
    expect(await screen.findByRole('button', { name: 'Đăng nhập' })).not.toBeNull();
    expect(container.querySelector('a.nav-user')).toBeNull();
    expect(screen.getByTestId('location-probe').textContent).toBe('/');
  });
});
