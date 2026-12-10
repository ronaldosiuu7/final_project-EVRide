// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, setTransportForTests } from './api.js';
import { AuthProvider, isCustomer, isStaffOrManager, useAuth } from './auth.jsx';
import RoleGuard from './RoleGuard.jsx';

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function grant(user) {
  return { access_token: 'tok', session_id: 's1', user };
}

function userForEmail(email) {
  const role = email.startsWith('staff') ? 'STAFF' : email.startsWith('manager') ? 'MANAGER' : 'CUSTOMER';
  return { id: '1', name: 'An', email, role };
}

// Props below mirror the App.jsx call sites verbatim.
const CUSTOMER_GUARD = {
  allow: isCustomer,
  forbiddenMessage: 'Tài khoản của bạn không có quyền truy cập khu vực khách hàng.',
  anonymousAction: 'login',
  loginMessage: 'Vui lòng đăng nhập tài khoản CUSTOMER để tiếp tục vào khu vực này.',
  loginSuccess: 'Đăng nhập thành công. Đang đưa bạn vào trang đã yêu cầu.',
  returnToPrefix: '/app',
};

const ADMIN_GUARD = {
  allow: isStaffOrManager,
  forbiddenMessage: 'Tài khoản của bạn không có quyền truy cập khu vực quản trị.',
  anonymousAction: 'home',
};

let currentUser = null;
let refreshGate = null;

function AuthProbe() {
  const { status, user, modal, notice, returnTo } = useAuth();
  return (
    <output data-testid="auth-probe">
      {status}|{user?.role ?? ''}|modal:{String(modal.open)}|mode:{modal.mode}|message:{modal.context?.message ?? ''}|success:{modal.context?.success ?? ''}|notice:{notice?.text ?? ''}|returnTo:{returnTo ?? ''}
    </output>
  );
}

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <output data-testid="location-probe">{pathname}{search}</output>;
}

function renderGuard({ path, guardProps }) {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="*" element={<RoleGuard {...guardProps}><div>secret-children</div></RoleGuard>} />
          <Route path="/" element={<div>home-probe</div>} />
          <Route path="/403" element={<div>forbidden-probe</div>} />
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
  restoreTransport = setTransportForTests(async (url, init) => {
    if (url.includes('/auth/login')) {
      currentUser = userForEmail(JSON.parse(init.body).email);
      return json(200, { data: grant(currentUser) });
    }
    if (url.includes('/auth/refresh')) {
      if (refreshGate) return refreshGate;
      return currentUser
        ? json(200, { data: grant(currentUser) })
        : json(401, { error: { code: 'SESSION_REVOKED', message: 'expired' } });
    }
    if (url.includes('/users/me')) {
      return currentUser
        ? json(200, { data: currentUser })
        : json(401, { error: { code: 'SESSION_REVOKED', message: 'expired' } });
    }
    return json(200, { data: null });
  });
});

afterAll(() => restoreTransport());

beforeEach(async () => {
  currentUser = null;
  refreshGate = null;
  await api.logout();
});

afterEach(() => cleanup());

async function loginAs(email) {
  await api.login({ email, password: 'secret' });
}

describe('RoleGuard', () => {
  it('customer policy: anonymous visitors go home with the login modal opened and returnTo preserved', async () => {
    renderGuard({ path: '/app/rentals?vehicleId=1', guardProps: CUSTOMER_GUARD });

    expect(await screen.findByText('home-probe')).not.toBeNull();
    expect(screen.queryByText('secret-children')).toBeNull();

    const probe = screen.getByTestId('auth-probe').textContent;
    expect(probe).toContain('modal:true');
    expect(probe).toContain('mode:login');
    expect(probe).toContain(`message:${CUSTOMER_GUARD.loginMessage}`);
    expect(probe).toContain(`success:${CUSTOMER_GUARD.loginSuccess}`);
    expect(probe).toContain('returnTo:/app/rentals?vehicleId=1');
    expect(screen.getByTestId('location-probe').textContent).toBe('/');
  });

  it('admin policy: anonymous visitors are redirected home without opening the auth modal', async () => {
    renderGuard({ path: '/admin/vehicles', guardProps: ADMIN_GUARD });

    expect(await screen.findByText('home-probe')).not.toBeNull();
    expect(screen.queryByText('secret-children')).toBeNull();

    const probe = screen.getByTestId('auth-probe').textContent;
    expect(probe).toContain('modal:false');
    expect(probe.endsWith('returnTo:')).toBe(true);
    expect(screen.getByTestId('location-probe').textContent).toBe('/');
  });

  it('customer policy: an authenticated non-customer gets the notice and a /403 redirect', async () => {
    await loginAs('staff@b.c');
    renderGuard({ path: '/app', guardProps: CUSTOMER_GUARD });

    expect(await screen.findByText('forbidden-probe')).not.toBeNull();
    expect(screen.queryByText('secret-children')).toBeNull();
    expect(screen.getByTestId('auth-probe').textContent).toContain(`notice:${CUSTOMER_GUARD.forbiddenMessage}`);
    expect(screen.getByTestId('location-probe').textContent).toBe('/403');
  });

  it('admin policy: an authenticated customer gets the notice and a /403 redirect', async () => {
    await loginAs('customer@b.c');
    renderGuard({ path: '/admin', guardProps: ADMIN_GUARD });

    expect(await screen.findByText('forbidden-probe')).not.toBeNull();
    expect(screen.queryByText('secret-children')).toBeNull();
    expect(screen.getByTestId('auth-probe').textContent).toContain(`notice:${ADMIN_GUARD.forbiddenMessage}`);
    expect(screen.getByTestId('location-probe').textContent).toBe('/403');
  });

  it('customer policy: an authenticated customer sees the children', async () => {
    await loginAs('customer@b.c');
    renderGuard({ path: '/app', guardProps: CUSTOMER_GUARD });

    expect(await screen.findByText('secret-children')).not.toBeNull();
    expect(screen.getByTestId('location-probe').textContent).toBe('/app');
  });

  it('admin policy: an authenticated staff user sees the children', async () => {
    await loginAs('staff@b.c');
    renderGuard({ path: '/admin', guardProps: ADMIN_GUARD });

    expect(await screen.findByText('secret-children')).not.toBeNull();
    expect(screen.getByTestId('location-probe').textContent).toBe('/admin');
  });

  it('renders the session skeleton while restoring and does not flash children', async () => {
    await loginAs('customer@b.c');

    let resolveRefresh;
    refreshGate = new Promise((resolve) => { resolveRefresh = resolve; });

    renderGuard({ path: '/app', guardProps: CUSTOMER_GUARD });

    expect(screen.getByText('Đang khôi phục phiên của bạn…')).not.toBeNull();
    expect(screen.queryByText('secret-children')).toBeNull();

    await act(async () => { resolveRefresh(json(200, { data: grant(currentUser) })); });

    expect(await screen.findByText('secret-children')).not.toBeNull();
  });
});
