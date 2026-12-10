// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { api, setTransportForTests } from './api.js';
import { AuthProvider } from './auth.jsx';
import StatusPage from './StatusPage.jsx';

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const USER = { id: '1', name: 'An', email: 'a@b.c', role: 'CUSTOMER' };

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
  restoreTransport = setTransportForTests(async (url) => {
    if (url.includes('/auth/login') || url.includes('/auth/refresh')) {
      return json(200, { data: { access_token: 'tok', session_id: 's1', user: USER } });
    }
    if (url.includes('/users/me')) return json(200, { data: USER });
    return json(200, { data: null });
  });
});

afterAll(() => restoreTransport());

afterEach(() => cleanup());

function renderStatus(props) {
  return render(
    <AuthProvider>
      <MemoryRouter>
        <StatusPage {...props} />
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('StatusPage', () => {
  it('renders the former 403 page texts and home link, without the customer link while anonymous', () => {
    const { container } = renderStatus(FORBIDDEN);

    expect(container.querySelector('.customer-status-code').textContent).toBe('403');
    expect(screen.getByRole('heading', { name: FORBIDDEN.title })).not.toBeNull();
    expect(screen.getByText(FORBIDDEN.text)).not.toBeNull();

    const home = screen.getByRole('link', { name: /Về Landing Page/ });
    expect(home.getAttribute('href')).toBe('/');
    expect(home.className).toBe('customer-primary-link');
    expect(screen.queryByRole('link', { name: /Vào Tài khoản của tôi/ })).toBeNull();
  });

  it('renders the former 404 page texts and, for an authenticated customer, the /app link', async () => {
    await api.login({ email: USER.email, password: 'secret' });
    const { container } = renderStatus(NOT_FOUND);

    expect(container.querySelector('.customer-status-code').textContent).toBe('404');
    expect(screen.getByRole('heading', { name: NOT_FOUND.title })).not.toBeNull();
    expect(screen.getByText(NOT_FOUND.text)).not.toBeNull();

    const home = screen.getByRole('link', { name: /Về Landing Page/ });
    expect(home.getAttribute('href')).toBe('/');
    expect(home.className).toBe('customer-primary-link');

    const account = await screen.findByRole('link', { name: /Vào Tài khoản của tôi/ });
    expect(account.getAttribute('href')).toBe('/app');
    expect(account.className).toBe('customer-secondary-link');
  });
});
