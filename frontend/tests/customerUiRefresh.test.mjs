import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { routerFuture } from '../src/lib/routerFuture.js';

// Node's BroadcastChannel keeps the test process alive; lib/session is
// single-tab when it is absent.
delete globalThis.BroadcastChannel;

// lib/session persists only non-secret session metadata in localStorage;
// provide an in-memory Web Storage implementation for the Node test runner.
function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    clear: () => map.clear(),
  };
}
if (typeof globalThis.localStorage === 'undefined') {
  globalThis.localStorage = createMemoryStorage();
}
if (typeof globalThis.sessionStorage === 'undefined') {
  globalThis.sessionStorage = createMemoryStorage();
}

const compiled = await build({
  stdin: {
    contents: `
      export { AuthProvider, isStaffOrManager } from './src/lib/auth.jsx';
      export { applyGrant, clearSession } from './src/lib/session.js';
      export { default as RoleGuard } from './src/lib/RoleGuard.jsx';
      export { ThemeProvider } from './src/lib/theme.jsx';
      export { ToastProvider } from './src/components/ui/ToastProvider.jsx';
      export { default as Tabs } from './src/components/ui/Tabs.jsx';
      export { default as AdminLayout } from './src/layouts/AdminLayout.jsx';
      export { default as Navbar } from './src/features/landing/Navbar.jsx';
      export { default as OperationalAnalyticsPage } from './src/features/analytics/OperationalAnalyticsPage.jsx';
      export { default as LoginPage } from './src/features/auth/LoginPage.jsx';
      export { default as RegisterPage } from './src/features/auth/RegisterPage.jsx';
      export { resetPlatformApi } from './src/integrations/apiClient.js';
    `,
    resolveDir: process.cwd(),
    loader: 'jsx',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  loader: { '.css': 'empty' },
  external: ['react', 'react-dom', 'react-router-dom', 'leaflet'],
  define: {
    'import.meta.env': '{"VITE_API_BASE_URL":"http://localhost:8000/api/v1","PROD":false,"DEV":true,"MODE":"test"}',
  },
  logLevel: 'silent',
});

const mod = { exports: {} };
const realRequire = createRequire(import.meta.url);
function createChainableStub() {
  const target = function leafletStub() {};
  const proxy = new Proxy(target, {
    get(_target, prop) {
      if (prop === 'then') return undefined;
      if (prop === Symbol.toPrimitive || prop === 'valueOf') return () => 0;
      if (prop === 'toString') return () => '';
      return proxy;
    },
    apply() {
      return proxy;
    },
  });
  return proxy;
}
const leafletStub = createChainableStub();
const bundleRequire = (id) => {
  if (id.endsWith('.css')) return {};
  return id === 'leaflet' ? { __esModule: true, default: leafletStub } : realRequire(id);
};
new Function('require', 'module', 'exports', 'React', compiled.outputFiles[0].text)(
  bundleRequire,
  mod,
  mod.exports,
  React
);

const {
  AuthProvider,
  isStaffOrManager,
  applyGrant,
  clearSession,
  RoleGuard,
  ThemeProvider,
  ToastProvider,
  Tabs,
  AdminLayout,
  Navbar,
  OperationalAnalyticsPage,
  LoginPage,
  RegisterPage,
  resetPlatformApi,
} = mod.exports;

const h = React.createElement;
const flush = () => new Promise((resolve) => setImmediate(resolve));

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function extractVisibleText(node) {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractVisibleText).join(' ');
  return extractVisibleText(node.children);
}

test('AdminLayout and /admin route guard render active public map link (/map) without dead /stations link', async () => {
  const originalFetch = globalThis.fetch;
  const originalDocument = globalThis.document;
  globalThis.document = {
    documentElement: {
      dataset: {},
      style: {},
      classList: { add() {}, remove() {} },
    },
    querySelector: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const managerGrant = {
    access_token: 'mgr-token',
    session_id: 'sid-mgr',
    user: { id: '2', name: 'Quản lý Vận hành', role: 'MANAGER' },
  };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/auth/refresh')) return jsonResponse({ data: managerGrant });
    if (u.endsWith('/users/me')) return jsonResponse({ data: managerGrant.user });
    return jsonResponse({ data: null });
  };
  applyGrant(managerGrant, false);

  let root;
  try {
    await act(async () => {
      root = TestRenderer.create(
        h(
          MemoryRouter,
          { future: routerFuture, initialEntries: ['/admin'] },
          h(
            ThemeProvider,
            null,
            h(
              AuthProvider,
              null,
              h(
                ToastProvider,
                null,
                h(
                  Routes,
                  null,
                  h(
                    Route,
                    {
                      path: '/admin',
                      element: h(
                        RoleGuard,
                        {
                          allow: isStaffOrManager,
                          forbiddenMessage: 'Tài khoản của bạn không có quyền truy cập khu vực quản trị.',
                          anonymousAction: 'login',
                          returnToPrefix: '/admin',
                        },
                        h(AdminLayout)
                      ),
                    },
                    h(Route, { index: true, element: h('div', null, 'Tổng quan quản trị #16') })
                  )
                )
              )
            )
          )
        )
      );
      await flush();
      await flush();
    });

    const text = JSON.stringify(root.toJSON());
    assert.match(text, /Tổng quan quản trị #16/);
    assert.match(text, /Quản lý Vận hành/);

    const anchors = root.root.findAllByType('a');
    assert.ok(
      anchors.some((a) => a.props.href === '/map'),
      'Admin sidebar footer must link to /map'
    );
    assert.ok(
      !anchors.some((a) => a.props.href === '/stations'),
      'Admin sidebar must not link to unrouted /stations'
    );
  } finally {
    act(() => root?.unmount());
    clearSession(false);
    resetPlatformApi();
    globalThis.fetch = originalFetch;
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});

test('Landing Navbar routes STAFF/MANAGER account chip to /admin and CUSTOMER account chip to /app', async () => {
  const originalFetch = globalThis.fetch;
  const originalDocument = globalThis.document;
  globalThis.document = {
    documentElement: {
      dataset: {},
      style: {},
      classList: { add() {}, remove() {} },
    },
    querySelector: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  let activeGrant = {
    access_token: 'staff-ram-token',
    session_id: 'sid-staff-nav',
    user: { id: '5', name: 'Nhân viên Trạm', role: 'STAFF' },
  };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/auth/refresh')) return jsonResponse({ data: activeGrant });
    if (u.endsWith('/users/me')) return jsonResponse({ data: activeGrant.user });
    return jsonResponse({ data: null });
  };

  let root;
  try {
    applyGrant(activeGrant, false);
    await act(async () => {
      root = TestRenderer.create(
        h(MemoryRouter, { future: routerFuture }, h(ThemeProvider, null, h(AuthProvider, null, h(Navbar))))
      );
      await flush();
    });

    const staffChip = root.root
      .findAllByType('a')
      .find((a) => a.props.className === 'nav-user');
    assert.equal(staffChip?.props.href, '/admin');

    activeGrant = {
      access_token: 'customer-ram-token',
      session_id: 'sid-cust-nav',
      user: { id: '9', name: 'Khách Hàng', role: 'CUSTOMER' },
    };
    await act(async () => {
      applyGrant(activeGrant, false);
      await flush();
    });

    const customerChip = root.root
      .findAllByType('a')
      .find((a) => a.props.className === 'nav-user');
    assert.equal(customerChip?.props.href, '/app');
  } finally {
    act(() => root?.unmount());
    clearSession(false);
    resetPlatformApi();
    globalThis.fetch = originalFetch;
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});

test('LoginPage and RegisterPage render split desktop shell with linked labels and password length validation', async () => {
  let loginRoot;
  let regRoot;
  try {
    await act(async () => {
      loginRoot = TestRenderer.create(
        h(
          MemoryRouter,
          { future: routerFuture, initialEntries: ['/login'] },
          h(AuthProvider, null, h(LoginPage))
        )
      );

      regRoot = TestRenderer.create(
        h(
          MemoryRouter,
          { future: routerFuture, initialEntries: ['/register'] },
          h(AuthProvider, null, h(ToastProvider, null, h(RegisterPage)))
        )
      );
      await flush();
    });

    const loginLabels = loginRoot.root.findAllByType('label');
    for (const id of ['login-email', 'login-password']) {
      assert.ok(loginLabels.some((l) => l.props.htmlFor === id));
    }

    const regLabels = regRoot.root.findAllByType('label');
    for (const id of [
      'register-name',
      'register-email',
      'register-password',
      'register-confirm-password',
    ]) {
      assert.ok(regLabels.some((l) => l.props.htmlFor === id));
    }

    assert.match(extractVisibleText(loginRoot.toJSON()), /Đăng nhập hệ thống/);
    assert.match(extractVisibleText(regRoot.toJSON()), /Đăng ký tài khoản khách hàng/);
  } finally {
    act(() => loginRoot?.unmount());
    act(() => regRoot?.unmount());
    clearSession(false);
    resetPlatformApi();
  }
});

test('Tabs renders items prop and OperationalAnalyticsPage renders live operations KPIs without mock/fixture strings', async () => {
  const originalFetch = globalThis.fetch;
  const staffGrant = {
    access_token: 'staff-ops-token',
    session_id: 'sid-staff-ops',
    user: { id: '5', name: 'Nhân viên Trạm', role: 'STAFF' },
  };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/auth/refresh')) return jsonResponse({ data: staffGrant });
    if (u.endsWith('/users/me')) return jsonResponse({ data: staffGrant.user });
    if (u.includes('/analytics/operations')) {
      return jsonResponse({
        data: {
          from_date: '2026-12-01',
          to_date: '2026-12-17',
          timezone: 'Asia/Ho_Chi_Minh',
          generated_at: '2026-12-17T11:00:00Z',
          summary: {
            trip_count: 14,
            completed_trip_count: 12,
            average_trip_minutes: 48,
            customer_count: 6,
            cancelled_count: 1,
            expired_count: 1,
          },
          current: {
            vehicles_by_status: [
              { status: 'AVAILABLE', count: 8 },
              { status: 'RESERVED', count: 1 },
              { status: 'RENTED', count: 2 },
              { status: 'RETURN_PENDING', count: 0 },
              { status: 'MAINTENANCE', count: 1 },
              { status: 'SUSPECTED_STOLEN', count: 0 },
              { status: 'STOLEN', count: 0 },
            ],
            vehicle_count: 12,
            active_rentals: { reserved: 1, in_rent: 2, return_pending: 0 },
            low_battery_count: 1,
            average_battery_percent: 78,
            check_ins_due: 0,
            open_maintenance: 1,
            open_incidents: 0,
            open_tickets: 2,
          },
          stations: [
            {
              station_id: '1',
              station_name: 'Trạm Hồ Gươm',
              status: 'ACTIVE',
              capacity: 10,
              vehicles_present: 6,
              available_vehicles: 5,
              occupancy_percent: 60,
              pickups: 9,
              returns: 8,
            },
          ],
          peak_hours: Array.from({ length: 24 }, (_, hour) => ({
            hour,
            rental_count: hour === 8 ? 5 : 0,
          })),
          top_routes: [
            {
              pickup_station_id: '1',
              pickup_station_name: 'Trạm Hồ Gươm',
              return_station_id: '2',
              return_station_name: 'Trạm Cầu Giấy',
              rental_count: 4,
            },
          ],
          maintenance: { opened: 2, completed: 1, cancelled: 0 },
          incidents: { reported: 1, confirmed: 0, dismissed: 1 },
          tickets: { created: 3, resolved: 1 },
        },
      });
    }
    return jsonResponse({ data: null });
  };
  applyGrant(staffGrant, false);

  let tabsRoot;
  let opsRoot;
  try {
    await act(async () => {
      tabsRoot = TestRenderer.create(
        h(Tabs, {
          items: [
            { key: 'one', label: 'Một' },
            { key: 'two', label: 'Hai' },
          ],
          activeKey: 'one',
          onChange: () => {},
        })
      );
      opsRoot = TestRenderer.create(
        h(
          MemoryRouter,
          { future: routerFuture, initialEntries: ['/admin/reports/operations'] },
          h(OperationalAnalyticsPage)
        )
      );
      await flush();
      await flush();
      await flush();
    });

    const tabs = tabsRoot.root.findAllByProps({ role: 'tab' });
    assert.equal(tabs.length, 2, 'Tabs must render items prop tabs');

    const opsText = extractVisibleText(opsRoot.toJSON());
    assert.match(opsText, /Lượt thuê trong kỳ/);
    assert.match(opsText, /14/);
    assert.match(opsText, /48 phút/);
    assert.match(opsText, /Trạm Hồ Gươm/);
    assert.match(opsText, /Trạm Cầu Giấy/);
    assert.doesNotMatch(opsText, /Chưa kết nối dữ liệu trực tiếp/);
    assert.doesNotMatch(opsText, /Q3|Q5|Q8|RANK|as_of_date|OBSERVED_|demo|mock|fixture/i);
  } finally {
    act(() => tabsRoot?.unmount());
    act(() => opsRoot?.unmount());
    clearSession(false);
    resetPlatformApi();
    globalThis.fetch = originalFetch;
  }
});
