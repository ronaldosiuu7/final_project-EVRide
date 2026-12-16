// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { installTransport, jsonResponse, makeGrant, renderWithAuth } from '../../lib/test-utils.js';
import { ToastProvider } from '../../components/ui';
import TicketDetailPage from './TicketDetailPage.jsx';

// F2 Pair A: identity change mid-flight must discard stale ticket loads and
// stop submitPatch / the upload->attach chain before any toast, reload or
// attach mutation applies to the new account.

const SESSION_MSG = 'Phiên đăng nhập đã thay đổi. Vui lòng thử lại.';
const TICKET = {
  id: '1', title: 'Hỏng xe máy', status: 'OPEN', rental_id: '10', created_by: '5',
  assigned_to: '5', description: 'Xe hỏng giữa đường', resolution_note: '',
  report_source: 'CUSTOMER', received_at: '2026-01-01T00:00:00Z',
  created_at: '2026-01-01T00:00:00Z', resolved_at: null, check_cycle: null,
};
const stats = { getTicket: 0, patch: 0, upload: 0, attach: 0 };
let gateTicket = null;
let gatePatch = null;
let gateUpload = null;
let currentUser = null;

const grantFor = (user) => jsonResponse(200, { data: makeGrant(user) });
function handler(url, init) {
  const method = init?.method || 'GET';
  if (url.includes('/auth/login')) {
    let email = '';
    try { email = JSON.parse(init?.body || '{}').email || ''; } catch { /* A */ }
    currentUser = email.includes('b@')
      ? { id: '2', role: 'MANAGER', name: 'Admin Hai' }
      : { id: '1', role: 'MANAGER', name: 'Admin Một' };
    return grantFor(currentUser);
  }
  if (url.includes('/auth/refresh')) return grantFor(currentUser);
  if (url.includes('/files/upload')) {
    stats.upload += 1;
    if (gateUpload) return gateUpload;
    return jsonResponse(200, { data: { file_id: '42', status: 'READY' } });
  }
  if (url.includes('/files/attachments')) return jsonResponse(200, { data: [], meta: { total: 0 } });
  if (url.includes('/files/') && url.includes('/attachments')) {
    stats.attach += 1;
    return jsonResponse(200, { data: { id: 'att-1', file_id: '42' } });
  }
  if (url.includes('/support-tickets/1')) {
    if (method === 'PATCH') {
      stats.patch += 1;
      if (gatePatch) return gatePatch;
      return jsonResponse(200, { data: TICKET });
    }
    stats.getTicket += 1;
    if (gateTicket) return gateTicket;
    return jsonResponse(200, { data: TICKET });
  }
  if (url.includes('/rentals/10')) {
    return jsonResponse(200, { data: { id: '10', vehicle_name: 'Xe máy A', vehicle_model_snapshot: 'Wave' } });
  }
  if (url.includes('/users/me')) return jsonResponse(200, { data: currentUser });
  if (url.includes('role=STAFF')) {
    return jsonResponse(200, { data: [
      { id: '5', name: 'Nhân viên Năm', role: 'STAFF', status: 'ACTIVE' },
      { id: '7', name: 'Nhân viên Bảy', role: 'STAFF', status: 'ACTIVE' },
    ] });
  }
  if (url.includes('role=MANAGER')) return jsonResponse(200, { data: [] });
  if (url.includes('/users/')) return jsonResponse(200, { data: { id: '5', name: 'Nhân viên Năm', role: 'STAFF' } });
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
  gateTicket = null; gatePatch = null; gateUpload = null;
  stats.getTicket = 0; stats.patch = 0; stats.upload = 0; stats.attach = 0;
});

async function loginAs(email) { await api.login({ email, password: 'secret' }); }

function renderPage() {
  return renderWithAuth(
    <ToastProvider>
      <Routes>
        <Route path="/admin/tickets/:ticketId" element={<TicketDetailPage />} />
      </Routes>
    </ToastProvider>,
    { route: '/admin/tickets/1' },
  );
}

async function renderLoaded() {
  await loginAs('a@b.c');
  const view = renderPage();
  await screen.findByText('Hỏng xe máy');
  return view;
}

function pngFile() {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const file = new File([bytes], 'evidence.png', { type: 'image/png' });
  // jsdom Blob lacks arrayBuffer(); fileBridge only needs the magic header.
  file.slice = () => ({ arrayBuffer: async () => bytes.buffer });
  return file;
}

describe('TicketDetailPage identity guards', () => {
  it('loads the ticket for the same identity (happy path)', async () => {
    await renderLoaded();
    expect((await screen.findAllByText(/Xe máy A/)).length).toBeGreaterThan(0);
    expect(stats.getTicket).toBeGreaterThanOrEqual(1);
  });

  it('never applies a ticket load that resolves after an identity switch', async () => {
    await loginAs('a@b.c');
    let resolveTicket;
    gateTicket = new Promise((resolve) => {
      resolveTicket = () => resolve(jsonResponse(200, { data: TICKET }));
    });
    renderPage();
    await waitFor(() => expect(stats.getTicket).toBe(1));

    await loginAs('b@b.c');
    resolveTicket();

    expect(await screen.findByText(SESSION_MSG)).toBeTruthy();
    expect(screen.queryByText('Hỏng xe máy')).toBeNull();
  });

  it('does not toast or reload when identity changes during submitPatch', async () => {
    await renderLoaded();
    let resolvePatch;
    gatePatch = new Promise((resolve) => {
      resolvePatch = () => resolve(jsonResponse(200, { data: TICKET }));
    });
    fireEvent.change(screen.getByLabelText(/Phân công nhân viên phụ trách/), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: /Chỉ cập nhật phân công/ }));
    await waitFor(() => expect(stats.patch).toBe(1));

    await loginAs('b@b.c');
    resolvePatch();

    expect(await screen.findByText(SESSION_MSG)).toBeTruthy();
    expect(screen.queryByText(/Đã cập nhật yêu cầu hỗ trợ/)).toBeNull();
  });

  it('never fires attach when identity changes between upload and attach', async () => {
    const { container } = await renderLoaded();
    let resolveUpload;
    gateUpload = new Promise((resolve) => {
      resolveUpload = () => resolve(jsonResponse(200, { data: { file_id: '42', status: 'READY' } }));
    });
    const input = await screen.findByLabelText(/Chọn ảnh bằng chứng/);
    fireEvent.change(input, { target: { files: [pngFile()] } });
    fireEvent.click(screen.getByRole('button', { name: /Tải lên/ }));
    await waitFor(() => expect(stats.upload).toBe(1));
    expect(container).toBeTruthy();

    await loginAs('b@b.c');
    resolveUpload();

    expect(await screen.findByText(SESSION_MSG)).toBeTruthy();
    expect(stats.attach).toBe(0);
    expect(screen.queryByText(/Đã tải lên và gắn ảnh/)).toBeNull();
  });

  it('uploads and attaches evidence for the same identity (happy path)', async () => {
    await renderLoaded();
    const input = await screen.findByLabelText(/Chọn ảnh bằng chứng/);
    fireEvent.change(input, { target: { files: [pngFile()] } });
    fireEvent.click(screen.getByRole('button', { name: /Tải lên/ }));

    expect(await screen.findByText(/Đã tải lên và gắn ảnh bằng chứng #42/)).toBeTruthy();
    expect(stats.upload).toBe(1);
    expect(stats.attach).toBe(1);
  });
});
