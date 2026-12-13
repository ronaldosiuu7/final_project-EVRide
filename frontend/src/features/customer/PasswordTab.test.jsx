// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { api, setTransportForTests } from '../../lib/api.js';
import { AuthProvider, useAuth } from '../../lib/auth.jsx';
import PasswordTab from './PasswordTab.jsx';

// K8b/K9 locks (survey-T5 Nhom 2/6): account change mid-change-password
// must not sign out, navigate, or open auth as the new session.

const calls = [];
let gate = null; // pending change-password promise when set
let currentUser = { id: '1', role: 'CUSTOMER' };

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const grantFor = (user) => json(200, { data: { access_token: `tok-${user.id}`, session_id: `s-${user.id}`, user } });
function defaultHandler(url, init) {
  if (url.includes('/auth/login')) {
    let email = '';
    try { email = JSON.parse(init?.body || '{}').email || ''; } catch { /* A */ }
    currentUser = email.includes('b@') ? { id: '2', role: 'CUSTOMER' } : { id: '1', role: 'CUSTOMER' };
    return grantFor(currentUser);
  }
  if (url.includes('/auth/refresh')) return grantFor(currentUser);
  if (url.includes('/users/me/change-password')) return gate || json(200, { data: {} });
  if (url.includes('/users/me')) return json(200, { data: currentUser });
  return json(200, { data: null });
}

let restoreTransport;
beforeAll(async () => {
  localStorage.clear();
  restoreTransport = setTransportForTests(async (url, init) => { calls.push({ url, init }); return defaultHandler(url, init); });
  await api.login({ email: 'a@b.c', password: 'secret' });
  calls.length = 0;
});
afterAll(() => restoreTransport());
afterEach(() => { cleanup(); calls.length = 0; gate = null; });

async function loginAs(email) {
  await api.login({ email, password: 'secret' });
  calls.length = 0;
}
function paths() {
  return calls.map((c) => c.url.replace('http://localhost:8000/api/v1', ''));
}
function Probe() {
  const { modal, notice, user } = useAuth();
  const location = useLocation();
  return (<div>
    <span data-testid="path">{location.pathname}</span>
    <span data-testid="modal">{modal.open ? modal.mode : 'closed'}</span>
    <span data-testid="notice">{notice?.text ?? ''}</span>
    <span data-testid="uid">{user?.id ?? ''}</span>
  </div>);
}
function renderTab() {
  return render(
    <MemoryRouter initialEntries={['/app/profile']}>
      <AuthProvider><Probe /><PasswordTab /></AuthProvider>
    </MemoryRouter>);
}
function fill(container, current, next, confirm) {
  fireEvent.change(container.querySelector('#current-password'), { target: { value: current } });
  fireEvent.change(container.querySelector('#new-password'), { target: { value: next } });
  fireEvent.change(container.querySelector('#confirm-password'), { target: { value: confirm } });
}

describe('PasswordTab (K8b/K9)', () => {
  it('declares current/new autocomplete tokens on all three password fields', async () => {
    await loginAs('a@b.c');
    const { container } = renderTab();
    await screen.findByTestId('uid');
    expect(container.querySelector('#current-password').getAttribute('autocomplete')).toBe('current-password');
    expect(container.querySelector('#new-password').getAttribute('autocomplete')).toBe('new-password');
    expect(container.querySelector('#confirm-password').getAttribute('autocomplete')).toBe('new-password');
  });

  it('rejects a new password shorter than 12 characters without calling the API', async () => {
    await loginAs('a@b.c');
    const { container } = renderTab();
    fill(container, 'old-password', 'short', 'short');
    fireEvent.submit(container.querySelector('form'));
    expect(await screen.findByText('Mật khẩu mới phải có ít nhất 12 ký tự.')).not.toBeNull();
    expect(paths().filter((p) => p.includes('/change-password'))).toEqual([]);
  });

  it('changes password, signs out, reopens login and navigates home on success', async () => {
    await loginAs('a@b.c');
    const { container } = renderTab();
    fill(container, 'old-password', 'new-password-123', 'new-password-123');
    fireEvent.submit(container.querySelector('form'));
    await waitFor(() => expect(screen.getByTestId('notice').textContent).toContain('Đã đổi mật khẩu.'));
    await waitFor(() => expect(paths().filter((p) => p.includes('/auth/logout'))).toHaveLength(1));
    expect(paths().filter((p) => p.includes('/change-password'))).toHaveLength(1);
    expect(screen.getByTestId('path').textContent).toBe('/');
    expect(screen.getByTestId('modal').textContent).toBe('login');
    expect(container.querySelector('#new-password').value).toBe('');
  });

  it('does not sign out, navigate or open auth when identity changes mid-change-password', async () => {
    await loginAs('a@b.c');
    let resolveGate;
    gate = new Promise((resolve) => { resolveGate = () => resolve(json(200, { data: {} })); });
    const { container } = renderTab();
    fill(container, 'old-password', 'new-password-123', 'new-password-123');
    fireEvent.submit(container.querySelector('form'));
    await waitFor(() => expect(calls.some((c) => c.url.includes('/change-password'))).toBe(true));

    await loginAs('b@b.c'); // different account while the request is pending
    resolveGate();

    await waitFor(() => expect(screen.getByTestId('notice').textContent).toBe('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.'));
    expect(screen.getByTestId('uid').textContent).toBe('2');
    expect(paths().filter((p) => p.includes('/auth/logout'))).toEqual([]);
    expect(screen.getByTestId('path').textContent).toBe('/app/profile');
    expect(screen.getByTestId('modal').textContent).toBe('closed');
  });
});
