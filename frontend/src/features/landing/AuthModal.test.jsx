// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { routerFuture } from '../../lib/routerFuture.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api.js';
import { installTransport, jsonResponse, makeUser } from '../../lib/test-utils.js';
import { AuthProvider, useAuth } from '../../lib/auth.jsx';
import NoticeToast from '../../lib/NoticeToast.jsx';
import AuthModal from './AuthModal.jsx';

// K7/K8 (Wave 0.5): lock AuthModal behaviour that refactors must not loosen —
// completeAuth() only navigates to /app-shaped targets and otherwise fails
// closed with a notice; password inputs carry the right autoComplete tokens
// and registration rejects passwords shorter than 12 chars before any API call.

const USER = makeUser({ id: '1', name: 'An', email: 'an@evride.example.com', role: 'CUSTOMER' });
const LOGIN_SUCCESS_NOTICE = 'Đã đăng nhập. Chọn trạm rồi bấm Giữ xe này để đặt xe.';

let currentUser = null;
let registerCalls = 0;
let authActions = null;

function AuthProbe() {
  authActions = useAuth();
  const { status, modal, returnTo } = authActions;
  return (
    <output data-testid="auth-probe">
      {status}|modal:{String(modal.open)}|returnTo:{returnTo ?? ''}|
    </output>
  );
}

function LocationProbe() {
  const { pathname, search, hash } = useLocation();
  return <output data-testid="location-probe">{pathname}{search}{hash}</output>;
}

function renderAuthApp() {
  return render(
    <AuthProvider>
      <MemoryRouter future={routerFuture} initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<><AuthModal /><NoticeToast /></>} />
          <Route path="/app" element={<div>app-home</div>} />
          <Route path="/app/*" element={<div>app-area</div>} />
          <Route path="/admin" element={<div>admin-area</div>} />
        </Routes>
        <AuthProbe />
        <LocationProbe />
      </MemoryRouter>
    </AuthProvider>,
  );
}

let restoreTransport;

beforeAll(() => {
  localStorage.clear();
  restoreTransport = installTransport(async (url, init) => {
    if (url.includes('/auth/register')) {
      registerCalls += 1;
      return jsonResponse(200, { data: { id: USER.id, email: USER.email } });
    }
    if (url.includes('/auth/login')) {
      currentUser = USER;
      return jsonResponse(200, { data: { access_token: 'tok-1', session_id: 's-1', user: USER } });
    }
    if (url.includes('/auth/refresh')) {
      return currentUser
        ? jsonResponse(200, { data: { access_token: 'tok-1', session_id: 's-1', user: USER } })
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
  registerCalls = 0;
  localStorage.clear();
  // Reduced-motion makes the success wipe finish in ~240ms instead of ~1.35s.
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  await api.logout();
});

afterEach(() => cleanup());

function openModal(mode, returnTo) {
  if (returnTo !== undefined) act(() => authActions.setReturnTo(returnTo));
  act(() => authActions.openAuth({ mode }));
}

function fillField(label, value) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function submitLogin() {
  fillField('Email', USER.email);
  fillField('Mật khẩu', 'secret-password');
  fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
}

function locationNow() {
  return screen.getByTestId('location-probe').textContent;
}

describe('AuthModal completeAuth allowlist (K7)', () => {
  it('navigates to /app after login when returnTo is exactly /app', async () => {
    renderAuthApp();
    openModal('login', '/app');
    await submitLogin();
    await waitFor(() => expect(locationNow()).toBe('/app'), { timeout: 4000 });
    expect(screen.getByTestId('auth-probe').textContent).toContain('returnTo:|');
  });

  it('navigates to a nested /app path with a query after login', async () => {
    renderAuthApp();
    openModal('login', '/app/rentals?vehicleId=1');
    await submitLogin();
    await waitFor(() => expect(locationNow()).toBe('/app/rentals?vehicleId=1'), { timeout: 4000 });
    expect(screen.getByTestId('auth-probe').textContent).toContain('returnTo:|');
  });

  it('navigates to /app with only a query', async () => {
    renderAuthApp();
    openModal('login', '/app?from=hero');
    await submitLogin();
    await waitFor(() => expect(locationNow()).toBe('/app?from=hero'), { timeout: 4000 });
  });

  it('navigates to /app with only a hash and clears returnTo', async () => {
    renderAuthApp();
    openModal('login', '/app#history');
    await submitLogin();
    await waitFor(() => expect(locationNow()).toBe('/app#history'), { timeout: 4000 });
    expect(screen.getByTestId('auth-probe').textContent).toContain('returnTo:|');
  });

  it.each([
    ['protocol-relative', '//evil.com'],
    ['absolute-url', 'https://evil.com'],
    ['admin-area', '/admin'],
    ['prefix-trick', '/app-evil'],
  ])('fails closed with a notice and no navigation for %s returnTo', async (_label, target) => {
    renderAuthApp();
    openModal('login', target);
    await submitLogin();
    await waitFor(() => expect(screen.getByText(LOGIN_SUCCESS_NOTICE)).toBeTruthy(), { timeout: 4000 });
    expect(locationNow()).toBe('/');
    expect(screen.getByTestId('auth-probe').textContent).toContain('returnTo:|');
    expect(screen.getByTestId('auth-probe').textContent).toContain('modal:false');
  });

  it('navigates after registration auto-login when returnTo is /app-shaped', async () => {
    renderAuthApp();
    openModal('register', '/app/rentals?vehicleId=9');
    fillField('Họ tên', USER.name);
    fillField('Email', USER.email);
    fillField('Mật khẩu', 'long-enough-password');
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));
    await waitFor(() => expect(locationNow()).toBe('/app/rentals?vehicleId=9'), { timeout: 4000 });
    expect(registerCalls).toBe(1);
  });

  it('clears returnTo when the modal is dismissed instead of completing auth', async () => {
    renderAuthApp();
    openModal('login', '/app/rentals');
    fireEvent.click(screen.getByRole('button', { name: 'Đóng khung đăng nhập' }));
    await waitFor(() => expect(screen.getByTestId('auth-probe').textContent).toContain('modal:false'));
    expect(screen.getByTestId('auth-probe').textContent).toContain('returnTo:|');
    expect(locationNow()).toBe('/');
  });
});

describe('AuthModal form contract (K8a)', () => {
  it('uses current-password autocomplete in login mode', async () => {
    renderAuthApp();
    openModal('login');
    await waitFor(() => expect(screen.getByLabelText('Mật khẩu')).toBeTruthy());
    expect(screen.getByLabelText('Mật khẩu').getAttribute('autocomplete')).toBe('current-password');
    expect(screen.getByLabelText('Email').getAttribute('autocomplete')).toBe('email');
  });

  it('uses new-password autocomplete in register mode', async () => {
    renderAuthApp();
    openModal('register');
    await waitFor(() => expect(screen.getByLabelText('Mật khẩu')).toBeTruthy());
    expect(screen.getByLabelText('Mật khẩu').getAttribute('autocomplete')).toBe('new-password');
    expect(screen.getByLabelText('Họ tên').getAttribute('autocomplete')).toBe('name');
    expect(screen.getByLabelText('Email').getAttribute('autocomplete')).toBe('email');
  });

  it('blocks registration with a password shorter than 12 chars before calling the API', async () => {
    renderAuthApp();
    openModal('register');
    fillField('Họ tên', USER.name);
    fillField('Email', USER.email);
    fillField('Mật khẩu', 'abc123');
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));
    await waitFor(() => expect(screen.getByText('Mật khẩu phải có ít nhất 12 ký tự.')).toBeTruthy());
    expect(registerCalls).toBe(0);
    expect(locationNow()).toBe('/');
  });
});
