// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { api, setTransportForTests } from '../../lib/api.js';
import { AuthProvider, useAuth } from '../../lib/auth.jsx';
import DocumentsTab from './DocumentsTab.jsx';

// K9/K10/K11 locks (survey-T5 Nhom 2/3/6): identity change mid-upload
// stops the KYC chain; sensitive previews are never cached; object URLs
// are revoked on close/unmount; ids come only from /files/(\d+)/download.

const DOC = { id: 'd1', document_type: 'CCCD', document_number_masked: '***7890', verified_status: 'PENDING' };
const calls = [];
const stats = { sensitive: 0, download: 0, upload: 0, create: 0 };
let gateFront = null;
let gateBack = null;
let sensitiveFrontUrl = 'https://files.example/files/123/download';
let currentUser = { id: '1', role: 'CUSTOMER' };

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const grantFor = (user) => json(200, { data: { access_token: `tok-${user.id}`, session_id: `s-${user.id}`, user } });
function blobResponse() {
  const headers = { 'content-type': 'image/png', 'content-disposition': 'attachment; filename="scan.png"' };
  return new Response(new Blob(['png-bytes'], { type: 'image/png' }), { status: 200, headers });
}
function defaultHandler(url, init) {
  if (url.includes('/auth/login')) {
    let email = '';
    try { email = JSON.parse(init?.body || '{}').email || ''; } catch { /* A */ }
    currentUser = email.includes('b@') ? { id: '2', role: 'CUSTOMER' } : { id: '1', role: 'CUSTOMER' };
    return grantFor(currentUser);
  }
  if (url.includes('/auth/refresh')) return grantFor(currentUser);
  if (url.includes('/user-documents/') && url.includes('/sensitive')) {
    stats.sensitive += 1;
    const data = { front_download_url: sensitiveFrontUrl, back_download_url: 'https://files.example/files/456/download' };
    return json(200, { data });
  }
  if (url.includes('/files/upload')) {
    stats.upload += 1;
    const name = init?.body?.get?.('file')?.name || '';
    if (gateFront && name.startsWith('front')) return gateFront;
    if (gateBack && name.startsWith('back')) return gateBack;
    return json(200, { data: { file_id: name.includes('back') ? 'f-back' : 'f-front' } });
  }
  if (url.includes('/download')) { stats.download += 1; return blobResponse(); }
  if (url.includes('/users/me/documents')) {
    if ((init?.method || 'GET') === 'POST') { stats.create += 1; return json(200, { data: { id: 'doc-new' } }); }
    return json(200, { data: [DOC], meta: { total: 1, page: 1, page_size: 100 } });
  }
  if (url.includes('/users/me')) return json(200, { data: currentUser });
  return json(200, { data: null });
}

let restoreTransport;
let blobSeq = 0;
beforeAll(async () => {
  localStorage.clear();
  URL.createObjectURL = vi.fn(() => `blob:mock-${(blobSeq += 1)}`);
  URL.revokeObjectURL = vi.fn(() => {});
  restoreTransport = setTransportForTests(async (url, init) => { calls.push({ url, init }); return defaultHandler(url, init); });
  await api.login({ email: 'a@b.c', password: 'secret' });
  calls.length = 0;
});
afterAll(() => { restoreTransport(); delete URL.createObjectURL; delete URL.revokeObjectURL; });
afterEach(() => {
  cleanup();
  calls.length = 0;
  gateFront = null;
  gateBack = null;
  sensitiveFrontUrl = 'https://files.example/files/123/download';
});

async function loginAs(email) {
  await api.login({ email, password: 'secret' });
  calls.length = 0;
}
function Probe() {
  const { notice } = useAuth();
  return <span data-testid="notice">{notice?.text ?? ''}</span>;
}
function renderTab() {
  return render(<MemoryRouter><AuthProvider><Probe /><DocumentsTab /></AuthProvider></MemoryRouter>);
}
function pickFile(container, selector, name) {
  fireEvent.change(container.querySelector(selector), { target: { files: [new File(['x'], name, { type: 'image/png' })] } });
}
function resetStats() {
  stats.sensitive = 0; stats.download = 0; stats.upload = 0; stats.create = 0;
  URL.createObjectURL.mockClear(); URL.revokeObjectURL.mockClear();
}
async function renderWithList() {
  await loginAs('a@b.c');
  resetStats();
  const view = renderTab();
  await screen.findByRole('button', { name: /Mặt trước/ });
  return view;
}

describe('DocumentsTab identity + sensitive preview (K9/K10/K11)', () => {
  it('uploads front then back and creates the document once on success', async () => {
    const { container } = await renderWithList();
    fireEvent.change(container.querySelector('#doc-number'), { target: { value: '001234567890' } });
    pickFile(container, '#doc-front', 'front.png');
    pickFile(container, '#doc-back', 'back.png');
    fireEvent.submit(container.querySelector('form'));
    await waitFor(() => expect(screen.getByTestId('notice').textContent).toContain('Đã nộp giấy tờ.'));
    expect(stats.upload).toBe(2);
    expect(stats.create).toBe(1);
    const create = calls.find((c) => c.url.includes('/users/me/documents') && c.init?.method === 'POST');
    expect(JSON.parse(create.init.body)).toMatchObject({
      document_number: '001234567890', front_file_id: 'f-front', back_file_id: 'f-back',
    });
  });

  it('stops the upload chain and never creates a document when identity changes after the front upload', async () => {
    const { container } = await renderWithList();
    let resolveFront;
    gateFront = new Promise((resolve) => { resolveFront = () => resolve(json(200, { data: { file_id: 'f-front' } })); });
    fireEvent.change(container.querySelector('#doc-number'), { target: { value: '001234567890' } });
    pickFile(container, '#doc-front', 'front.png');
    pickFile(container, '#doc-back', 'back.png');
    fireEvent.submit(container.querySelector('form'));
    await waitFor(() => expect(stats.upload).toBe(1));

    await loginAs('b@b.c'); // different account while the front upload is pending
    const uploadsAtSwitch = stats.upload;
    resolveFront();

    await waitFor(() => expect(screen.getByTestId('notice').textContent).toBe('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.'));
    expect(stats.upload).toBe(uploadsAtSwitch); // back side never uploaded
    expect(stats.create).toBe(0);
  });

  it('never creates a document when identity changes after the back upload (second checkpoint)', async () => {
    const { container } = await renderWithList();
    let resolveBack;
    gateBack = new Promise((resolve) => { resolveBack = () => resolve(json(200, { data: { file_id: 'f-back' } })); });
    fireEvent.change(container.querySelector('#doc-number'), { target: { value: '001234567890' } });
    pickFile(container, '#doc-front', 'front.png');
    pickFile(container, '#doc-back', 'back.png');
    fireEvent.submit(container.querySelector('form'));
    await waitFor(() => expect(stats.upload).toBe(2)); // front done, back in flight

    await loginAs('b@b.c'); // different account while the back upload is pending
    resolveBack();

    await waitFor(() => expect(screen.getByTestId('notice').textContent).toBe('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.'));
    expect(stats.upload).toBe(2);
    expect(stats.create).toBe(0);
  });

  it('re-requests the sensitive document on every open (no caching) and revokes on close/unmount', async () => {
    const { unmount } = await renderWithList();
    fireEvent.click(screen.getByRole('button', { name: /Mặt trước/ }));
    const firstUrl = (await screen.findByAltText('Ảnh mặt trước của giấy tờ')).getAttribute('src');
    expect(firstUrl).toMatch(/^blob:mock-/);

    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    await waitFor(() => expect(screen.queryByAltText('Ảnh mặt trước của giấy tờ')).toBeNull());
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(firstUrl);
    const afterFirstOpen = { sensitive: stats.sensitive, download: stats.download };

    // Re-opening the SAME side must re-request too (per-side cache would fail here).
    fireEvent.click(screen.getByRole('button', { name: /Mặt trước/ }));
    await screen.findByAltText('Ảnh mặt trước của giấy tờ');
    expect(stats.sensitive).toBe(afterFirstOpen.sensitive + 1);
    expect(stats.download).toBe(afterFirstOpen.download + 1);

    fireEvent.click(screen.getByRole('button', { name: /Mặt sau/ }));
    await screen.findByAltText('Ảnh mặt sau của giấy tờ');
    expect(stats.sensitive).toBe(3);
    expect(stats.download).toBe(3);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(3);

    const lastUrl = (await screen.findByAltText('Ảnh mặt sau của giấy tờ')).getAttribute('src');
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(lastUrl);
  });

  it('refuses a sensitive URL that does not match /files/(digits)/download', async () => {
    sensitiveFrontUrl = 'https://cdn.example/scan.png';
    await renderWithList();
    fireEvent.click(screen.getByRole('button', { name: /Mặt trước/ }));
    await waitFor(() => expect(screen.getByTestId('notice').textContent).toBe('Giấy tờ này chưa có ảnh để xem.'));
    expect(stats.download).toBe(0);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
