// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { routerFuture } from './routerFuture.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { api } from './api.js';
import { installTransport, jsonResponse, makeUser } from './test-utils.js';
import { AuthProvider } from './auth.jsx';
import StatusPage from './StatusPage.jsx';

const USER = makeUser({ id: '1', name: 'An', email: 'a@b.c', role: 'CUSTOMER' });

// Props below mirror the App.jsx /403 and * routes verbatim.
const FORBIDDEN = {
  code: '403',
  title: 'Không có quyền truy cập',
  text: 'Tài khoản của bạn không đủ quyền để mở khu vực khách hàng của EVRide.',
};

const NOT_FOUND = {
  code: '404',
  title: 'Không tìm thấy trang',
  text: 'Đường dẫn bạn truy cập không tồn tại hoặc đã được di chuyển.',
};

let restoreTransport;

beforeAll(() => {
  localStorage.clear();
  restoreTransport = installTransport(async (url) => {
    if (url.includes('/auth/login') || url.includes('/auth/refresh')) {
      return jsonResponse(200, { data: { access_token: 'tok', session_id: 's1', user: USER } });
    }
    if (url.includes('/users/me')) return jsonResponse(200, { data: USER });
    return jsonResponse(200, { data: null });
  }).restore;
});

afterAll(() => restoreTransport());

afterEach(() => cleanup());

function renderStatus(props) {
  return render(
    <AuthProvider>
      <MemoryRouter future={routerFuture}>
        <StatusPage {...props} />
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('StatusPage', () => {
  it('renders the former 403 page texts and home link, without the customer link while anonymous', () => {
    const { container } = renderStatus(FORBIDDEN);

    expect(container.querySelector('.status-code').textContent).toBe('403');
    expect(screen.getByRole('heading', { name: FORBIDDEN.title })).not.toBeNull();
    expect(screen.getByText(FORBIDDEN.text)).not.toBeNull();

    const home = screen.getByRole('link', { name: /Về trang chủ/ });
    expect(home.getAttribute('href')).toBe('/');
    expect(home.className).toBe('status-link-primary');
    expect(screen.queryByRole('link', { name: /Vào Tài khoản của tôi/ })).toBeNull();
  });

  it('renders the former 404 page texts and, for an authenticated customer, the /app link', async () => {
    await api.login({ email: USER.email, password: 'secret' });
    const { container } = renderStatus(NOT_FOUND);

    expect(container.querySelector('.status-code').textContent).toBe('404');
    expect(screen.getByRole('heading', { name: NOT_FOUND.title })).not.toBeNull();
    expect(screen.getByText(NOT_FOUND.text)).not.toBeNull();

    const home = screen.getByRole('link', { name: /Về trang chủ/ });
    expect(home.getAttribute('href')).toBe('/');
    expect(home.className).toBe('status-link-primary');

    const account = await screen.findByRole('link', { name: /Vào Tài khoản của tôi/ });
    expect(account.getAttribute('href')).toBe('/app');
    expect(account.className).toBe('status-link-secondary');
  });
});
