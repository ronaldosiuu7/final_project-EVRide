// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api.js';
import { installTransport, jsonResponse, makeGrant, makeUser, renderWithAuth } from '../../lib/test-utils.js';
import { ToastProvider } from '../../components/ui';
import AdminDocumentVerifyPage from './AdminDocumentVerifyPage.jsx';

const MSG = 'Phiên đăng nhập đã thay đổi. Vui lòng thử lại.';
const SENSITIVE = {
  id: '5', document_type: 'CCCD', document_number: '001234567890',
  front_download_url: null, back_download_url: null,
};
const QUEUE_DOC = {
  id: '5',
  user_id: '9',
  customer_name: 'Trần Văn Khách',
  customer_email: 'khach@evride.vn',
  document_type: 'CCCD',
  document_number_masked: '********7890',
  verified_status: 'PENDING',
  created_at: '2026-12-10T08:00:00Z',
};
const VERIFIED = {
  id: '5', verified_status: 'VERIFIED', document_number_masked: '********7890',
  verified_birth_date: '1990-01-01', expires_on: '2030-01-01', verified_by: '2',
  verified_at: new Date().toISOString(),
};

const stats = { sensitive: 0, verify: 0, queue: 0 };
let gateSensitive = null;
let gateVerify = null;
let currentUser = makeUser({ id: '1' });

function handler(url, init) {
  if (url.includes('/auth/login')) {
    let email = '';
    try { email = JSON.parse(init?.body || '{}').email || ''; } catch { /* A */ }
    currentUser = email.includes('b@') ? makeUser({ id: '2' }) : makeUser({ id: '1' });
    return jsonResponse(200, { data: makeGrant(currentUser) });
  }
  if (url.includes('/auth/refresh')) return jsonResponse(200, { data: makeGrant(currentUser) });
  if (url.includes('/user-documents/5/sensitive')) { stats.sensitive += 1; return gateSensitive || jsonResponse(200, { data: SENSITIVE }); }
  if (url.includes('/user-documents/5/verification')) { stats.verify += 1; return gateVerify || jsonResponse(200, { data: VERIFIED }); }
  if (url.includes('/user-documents?') || url.endsWith('/user-documents')) {
    stats.queue += 1;
    return jsonResponse(200, {
      data: [QUEUE_DOC],
      meta: { page: 1, page_size: 20, total: 1 },
    });
  }
  if (url.includes('/users/me')) return jsonResponse(200, { data: currentUser });
  return jsonResponse(200, { data: null });
}

let restoreTransport;
beforeAll(async () => {
  localStorage.clear();
  restoreTransport = installTransport(handler).restore;
  await api.login({ email: 'a@b.c', password: 'secret' });
});
afterAll(() => restoreTransport());
afterEach(() => {
  cleanup();
  gateSensitive = null; gateVerify = null;
  stats.sensitive = 0; stats.verify = 0; stats.queue = 0;
});

async function loginAs(email) { await api.login({ email, password: 'secret' }); }

async function renderPage() {
  await loginAs('a@b.c');
  return renderWithAuth(<ToastProvider><AdminDocumentVerifyPage /></ToastProvider>);
}

async function lookupDoc() {
  const input = screen.getByPlaceholderText(/Nhập ID giấy tờ/);
  fireEvent.change(input, { target: { value: '5' } });
  fireEvent.submit(input.closest('form'));
  await screen.findByText('Hồ sơ giấy tờ #5');
}

function fillVerifyDates() {
  fireEvent.change(screen.getByLabelText(/Ngày sinh xác minh/), { target: { value: '1990-01-01' } });
  fireEvent.change(screen.getByLabelText(/Ngày hết hạn giấy tờ/), { target: { value: '2030-01-01' } });
}

describe('AdminDocumentVerifyPage identity guards', () => {
  it('renders pending queue and loads sensitive view when clicking Thẩm định', async () => {
    await renderPage();
    await screen.findByText('Trần Văn Khách');
    fireEvent.click(screen.getByRole('button', { name: 'Thẩm định' }));
    await screen.findByText('Hồ sơ giấy tờ #5');
    expect(screen.getByText('Số giấy tờ (Che mặc định)').closest('.detail-item').textContent).toContain('********7890');
  });

  it('happy path: lookup shows the doc and verify applies the result', async () => {
    await renderPage();
    await lookupDoc();
    expect(screen.getByText('Số giấy tờ (Che mặc định)').closest('.detail-item').textContent).toContain('********7890');

    fillVerifyDates();
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận duyệt hồ sơ' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận', exact: true }));

    await screen.findByText('Kết quả xác minh đã lưu');
    expect(screen.getByText(/Đã cập nhật kết quả xác minh/)).toBeTruthy();
  });

  it('B2: sensitive lookup resolving after an identity switch never renders the document', async () => {
    await renderPage();
    let resolveGate;
    gateSensitive = new Promise((resolve) => { resolveGate = () => resolve(jsonResponse(200, { data: SENSITIVE })); });
    const input = screen.getByPlaceholderText(/Nhập ID giấy tờ/);
    fireEvent.change(input, { target: { value: '5' } });
    fireEvent.submit(input.closest('form'));
    await waitFor(() => expect(stats.sensitive).toBe(1));

    await loginAs('b@b.c');
    resolveGate();

    await waitFor(() => expect(screen.getByText(MSG)).toBeTruthy());
    expect(screen.queryByText('Hồ sơ giấy tờ #5')).toBeNull();
    expect(screen.queryByText('Số giấy tờ (Che mặc định)')).toBeNull();
  });

  it('B2: verify resolving after an identity switch is not applied (no verified card/toast)', async () => {
    await renderPage();
    await lookupDoc();
    fillVerifyDates();

    let resolveGate;
    gateVerify = new Promise((resolve) => { resolveGate = () => resolve(jsonResponse(200, { data: VERIFIED })); });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận duyệt hồ sơ' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận', exact: true }));
    await waitFor(() => expect(stats.verify).toBe(1));

    await loginAs('b@b.c');
    resolveGate();

    await waitFor(() => expect(screen.getByText(MSG)).toBeTruthy());
    expect(screen.queryByText('Kết quả xác minh đã lưu')).toBeNull();
    expect(screen.queryByText(/Đã cập nhật kết quả xác minh/)).toBeNull();
  });
});
