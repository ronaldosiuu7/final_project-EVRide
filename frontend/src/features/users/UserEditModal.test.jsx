// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api.js';
import { installTransport, jsonResponse, makeGrant, renderWithAuth } from '../../lib/test-utils.js';
import { ToastProvider } from '../../components/ui';
import UserEditModal from './UserEditModal.jsx';

// F2 Pair A: identity change mid-update must block toast/onSuccess (and the
// self-deactivate signOut branch) in executeUpdate, success and catch alike.

const SESSION_MSG = 'Phiên đăng nhập đã thay đổi. Vui lòng thử lại.';
const TARGET = { id: '9', name: 'Tên Cũ', email: 'old@x.c', role: 'STAFF', status: 'ACTIVE' };
const UPDATED = { ...TARGET, name: 'Tên Mới' };
const stats = { patch: 0 };
let gatePatch = null;
let patchResponse = () => jsonResponse(200, { data: UPDATED });
let currentUser = null;

const grantFor = (user) => jsonResponse(200, { data: makeGrant(user) });
function handler(url, init) {
  if (url.includes('/auth/login')) {
    let email = '';
    try { email = JSON.parse(init?.body || '{}').email || ''; } catch { /* A */ }
    currentUser = email.includes('b@')
      ? { id: '2', role: 'MANAGER', name: 'Admin Hai' }
      : { id: '1', role: 'MANAGER', name: 'Admin Một' };
    return grantFor(currentUser);
  }
  if (url.includes('/auth/refresh')) return grantFor(currentUser);
  if (url.includes('/users/me')) return jsonResponse(200, { data: currentUser });
  if (url.includes('/users/9')) {
    stats.patch += 1;
    if (gatePatch) return gatePatch;
    return patchResponse();
  }
  return jsonResponse(200, { data: null });
}

let restoreTransport;
beforeAll(async () => {
  localStorage.clear();
  const transport = installTransport(handler);
  restoreTransport = transport.restore;
  await api.login({ email: 'a@b.c', password: 'secret' });
});
afterAll(() => restoreTransport());
afterEach(() => {
  cleanup();
  gatePatch = null;
  patchResponse = () => jsonResponse(200, { data: UPDATED });
  stats.patch = 0;
});

async function loginAs(email) { await api.login({ email, password: 'secret' }); }

function renderModal(onSuccess = vi.fn()) {
  return renderWithAuth(
    <ToastProvider>
      <UserEditModal user={TARGET} onClose={vi.fn()} onSuccess={onSuccess} />
    </ToastProvider>,
  );
}

async function submitRename() {
  fireEvent.change(screen.getByLabelText(/Họ và tên/), { target: { value: 'Tên Mới' } });
  fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/ }));
  await waitFor(() => expect(stats.patch).toBe(1));
}

describe('UserEditModal identity guards', () => {
  it('updates, toasts and calls onSuccess for the same identity (happy path)', async () => {
    await loginAs('a@b.c');
    const onSuccess = vi.fn();
    renderModal(onSuccess);
    await submitRename();

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(UPDATED));
    expect(await screen.findByText(/Đã cập nhật tài khoản #9/)).toBeTruthy();
  });

  it('blocks toast/onSuccess when identity changes during updateUser', async () => {
    await loginAs('a@b.c');
    const onSuccess = vi.fn();
    let resolvePatch;
    gatePatch = new Promise((resolve) => { resolvePatch = () => resolve(patchResponse()); });
    renderModal(onSuccess);
    await submitRename();

    await loginAs('b@b.c');
    resolvePatch();

    expect(await screen.findByText(SESSION_MSG)).toBeTruthy();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.queryByText(/Đã cập nhật tài khoản/)).toBeNull();
  });

  it('shows the session-changed message instead of stale field errors (catch branch)', async () => {
    await loginAs('a@b.c');
    let resolvePatch;
    gatePatch = new Promise((resolve) => {
      resolvePatch = () => resolve(jsonResponse(422, {
        error: { code: 'VALIDATION_ERROR', message: 'Dữ liệu không hợp lệ.', details: { fields: [{ field: 'name', message: 'Tên bị trùng.' }] } },
      }));
    });
    const onSuccess = vi.fn();
    renderModal(onSuccess);
    await submitRename();

    await loginAs('b@b.c');
    resolvePatch();

    expect(await screen.findByText(SESSION_MSG)).toBeTruthy();
    expect(screen.queryByText('Tên bị trùng.')).toBeNull();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
