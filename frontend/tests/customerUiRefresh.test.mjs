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

// authBridge.jsx was deleted (T3 5B): session now lives in lib/session and is
// exposed to UI through lib/auth.jsx's AuthProvider. The bundle therefore
// imports AuthProvider from lib/auth.jsx and the session primitives
// (applyGrant/getSnapshot) from lib/session.js, mirroring the
// customerLifecycle.test.mjs Phase-5 pattern. AuthProvider takes no props;
// session state is established on the lib/session singleton with applyGrant.
//
// Ratified-DROP page re-exports (CustomerHomePage, CustomerProfilePage,
// CustomerWalletPage, CustomerRentalListPage, CustomerStationListPage,
// CustomerVehicleListPage, CustomerTicketListPage, CustomerFaqPage) and the
// non-existent authBridgeRequireRole shim were removed so these pages have 0
// importers (T2 wave-2 precondition). Their tests were stripped; see per-item
// notes below.
const compiled = await build({
  stdin: {
    contents: `
      export { AuthProvider, isStaffOrManager } from './src/lib/auth.jsx';
      export { applyGrant, clearSession, getSnapshot } from './src/lib/session.js';
      export { default as RoleGuard } from './src/lib/RoleGuard.jsx';
      export { ThemeProvider } from './src/lib/theme.jsx';
      export { ToastProvider } from './src/components/ui/ToastProvider.jsx';
      export { default as Tabs } from './src/components/ui/Tabs.jsx';
      export { default as CustomerLayout } from './src/layouts/CustomerLayout.jsx';
      export { default as AdminLayout } from './src/layouts/AdminLayout.jsx';
      export { default as CustomerRentalDetailPage } from './src/features/rentals/CustomerRentalDetailPage.jsx';
      export { default as CustomerPromotionsPage } from './src/features/promotions/CustomerPromotionsPage.jsx';
      export { default as OperationalAnalyticsPage } from './src/features/analytics/OperationalAnalyticsPage.jsx';
      export { default as LoginPage } from './src/features/auth/LoginPage.jsx';
      export { default as RegisterPage } from './src/features/auth/RegisterPage.jsx';
      export { default as ReserveVehicleModal } from './src/features/rentals/ReserveVehicleModal.jsx';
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
  define: { 'import.meta.env': '{"VITE_API_BASE_URL":"http://localhost:8000/api/v1","PROD":false,"DEV":true,"MODE":"test"}' },
  logLevel: 'silent',
});

const mod = { exports: {} };
// Leaflet touches `window`/`document` at module load. These tests never mount
// a real map DOM, so keep it external and stub the require seam instead.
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
  CustomerLayout,
  AdminLayout,
  CustomerRentalDetailPage,
  CustomerPromotionsPage,
  OperationalAnalyticsPage,
  LoginPage,
  RegisterPage,
  ReserveVehicleModal,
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

test('CustomerLayout renders accessible desktop navigation, Escape-dismissible account/mobile menus, and password modal with linked labels', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const keyListeners = new Set();
  const sessionUser = { id: '9', name: 'Nguyễn Minh An', email: 'an.nguyen@evride.test', role: 'CUSTOMER' };
  const sessionGrant = { access_token: 'ram-token', session_id: 'sid-1', user: sessionUser };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/auth/refresh')) return jsonResponse({ data: sessionGrant });
    if (u.endsWith('/users/me')) return jsonResponse({ data: sessionUser });
    return jsonResponse({ data: null });
  };
  globalThis.window = {
    addEventListener: (type, fn) => {
      if (type === 'keydown') keyListeners.add(fn);
    },
    removeEventListener: (type, fn) => {
      if (type === 'keydown') keyListeners.delete(fn);
    },
  };
  globalThis.document = { activeElement: null };

  // Session established on the lib/session singleton (replaces the deleted
  // authBridge sessionManager/externalAuth props).
  applyGrant(sessionGrant, false);

  let root;
  try {
    await act(async () => {
      root = TestRenderer.create(
        h(
          MemoryRouter,
          { future: routerFuture, initialEntries: ['/stations'] },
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
                  { path: '/', element: h(CustomerLayout) },
                  h(Route, { path: 'stations', element: h('div', null, 'Nội dung trạm') })
                )
              )
            )
          )
        )
      );
      await flush();
    });

    const skipLink = root.root.findAllByType('a').find(
      (a) => a.props.href === '#customer-main-content'
    );
    assert.ok(skipLink, 'Skip link must target #customer-main-content');

    const trigger = root.root.findAllByType('button').find(
      (btn) => btn.props['aria-haspopup'] === 'menu'
    );
    assert.ok(trigger, 'Account menu trigger button must exist');
    assert.equal(trigger.props['aria-expanded'], false);

    act(() => trigger.props.onClick());
    assert.equal(trigger.props['aria-expanded'], true);
    const renderedMenu = JSON.stringify(root.toJSON());
    assert.match(renderedMenu, /Hồ sơ & Giấy tờ/);
    assert.match(renderedMenu, /Đổi mật khẩu/);
    assert.doesNotMatch(renderedMenu, /CUSTOMER/);

    act(() => {
      for (const fn of keyListeners) fn({ key: 'Escape' });
    });
    assert.equal(trigger.props['aria-expanded'], false);

    act(() => trigger.props.onClick());
    const pwMenuBtn = root.root.findAllByType('button').find(
      (btn) =>
        btn.props.role === 'menuitem' &&
        btn.findAllByType('span').some((s) => s.children.includes('Đổi mật khẩu'))
    );
    act(() => pwMenuBtn.props.onClick());

    const dialog = root.root.findAllByProps({ role: 'dialog' })[0];
    assert.ok(dialog, 'Change password modal must open');
    const pwInputs = dialog.findAllByType('input');
    assert.equal(pwInputs.length, 3);
    for (const inp of pwInputs) {
      assert.ok(inp.props.id, 'Every password input must have an id');
      const matchingLabel = dialog.findAllByType('label').find(
        (lbl) => lbl.props.htmlFor === inp.props.id
      );
      assert.ok(matchingLabel, `Label htmlFor must match input id ${inp.props.id}`);
    }
  } finally {
    act(() => root?.unmount());
    clearSession(false);
    resetPlatformApi();
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
  }
});

test('ReserveVehicleModal displays upfront pricing summary and sends Idempotency-Key on confirm', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  globalThis.window = { addEventListener: () => {}, removeEventListener: () => {} };
  globalThis.document = { activeElement: null };
  let root;
  let capturedHeaders = null;
  resetPlatformApi();

  globalThis.fetch = async (url, options = {}) => {
    capturedHeaders = options.headers || {};
    return jsonResponse({
      data: { id: '9001', status: 'RESERVED' },
    });
  };

  try {
    await act(async () => {
      root = TestRenderer.create(
        h(
          MemoryRouter,
          { future: routerFuture },
          h(ToastProvider, null,
            h(ReserveVehicleModal, {
              vehicle: {
                id: '501',
                name: 'EV-Klara-09',
                model: 'VinFast Klara S',
                battery_percent: 88,
                current_station_id: '101',
                first_30_minutes_price: '25000',
                extra_minute_price: '1000',
                deposit_amount: '200000',
              },
              station: {
                id: '101',
                name: 'Trạm Bến Thành',
                address: '01 Lê Lợi, Quận 1',
                opens_at: null,
                closes_at: null,
              },
              onClose: () => {},
            })
          )
        )
      );
    });

    const text = JSON.stringify(root.toJSON());
    assert.match(text, /Xác nhận giữ xe máy điện \(30 phút\)/);
    assert.match(text, /Số dư ví tối thiểu cần có/);
    assert.match(text, /CCCD đã xác minh/);

    const confirmBtn = root.root
      .findAllByType('button')
      .find((b) => String(b.props.className || '').includes('btn-primary'));
    assert.ok(confirmBtn);

    await act(async () => {
      await confirmBtn.props.onClick();
      await flush();
    });

    assert.ok(capturedHeaders, 'POST /rentals must be called');
    const headerKeys = Object.keys(capturedHeaders).map((k) => k.toLowerCase());
    assert.ok(headerKeys.includes('idempotency-key'), 'Idempotency-Key header must be preserved');
  } finally {
    act(() => root?.unmount());
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    resetPlatformApi();
  }
});

test('CustomerRentalDetailPage renders RESERVED hold banner, stats strip, and cancel button without self-pickup button', async () => {
  const originalFetch = globalThis.fetch;
  let root;
  resetPlatformApi();

  const customerGrant = {
    access_token: 'ram-token',
    session_id: 'sid-1',
    user: { id: '9', name: 'An', role: 'CUSTOMER' },
  };
  applyGrant(customerGrant, false);

  const futureExpiry = new Date(Date.now() + 20 * 60 * 1000).toISOString();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/auth/refresh')) return jsonResponse({ data: customerGrant });
    if (u.endsWith('/users/me')) return jsonResponse({ data: customerGrant.user });
    if (u.includes('/handovers')) {
      return jsonResponse({ data: [], meta: { page: 1, page_size: 20, total: 0 } });
    }
    if (u.includes('/stations/101')) {
      return jsonResponse({
        data: {
          id: '101',
          name: 'Trạm Bến Thành',
          address: '01 Lê Lợi, Quận 1',
          opens_at: null,
          closes_at: null,
          available_spaces: 5,
        },
      });
    }
    return jsonResponse({
      data: {
        id: '9001',
        status: 'RESERVED',
        vehicle_name: 'EV-Klara-09',
        vehicle_model_snapshot: 'VinFast Klara S',
        pickup_station_id: '101',
        created_at: '2026-11-26T10:00:00Z',
        expires_at: futureExpiry,
        first_30_minutes_price_snapshot: '25000',
        extra_minute_price_snapshot: '1000',
        deposit_amount_snapshot: '200000',
        deposit_held: '0',
      },
    });
  };

  try {
    await act(async () => {
      root = TestRenderer.create(
        h(
          MemoryRouter,
          { future: routerFuture, initialEntries: ['/rentals/9001'] },
          h(
            AuthProvider,
            null,
            h(ToastProvider, null,
              h(Routes, null,
                h(Route, { path: '/rentals/:rentalId', element: h(CustomerRentalDetailPage) })
                )
              )
            )
          )
        );
      await flush();
      await flush();
      await flush();
    });

    const text = JSON.stringify(root.toJSON());
    assert.match(text, /EV-Klara-09/);
    assert.match(text, /Thời gian giữ chỗ còn lại:/);
    assert.match(text, /Hủy giữ xe/);
    assert.match(text, /Trạm Bến Thành/);
    assert.doesNotMatch(text, /RESERVED|GET \/api|Xác nhận nhận xe ngay/);
  } finally {
    act(() => root?.unmount());
    clearSession(false);
    resetPlatformApi();
    globalThis.fetch = originalFetch;
  }
});

test('CustomerPromotionsPage renders available voucher cards and triggers claim with Idempotency-Key', async () => {
  const originalFetch = globalThis.fetch;
  let root;
  let claimHeaders = null;
  resetPlatformApi();

  globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    if (options.method === 'POST' && u.includes('/claim')) {
      claimHeaders = options.headers || {};
      return jsonResponse({ data: { id: 'cl-1', promotion_id: 'p-1' } }, 201);
    }
    if (u.includes('/promotions/my')) {
      return jsonResponse({ data: [], meta: { page: 1, page_size: 10, total: 0 } });
    }
    return jsonResponse({
      data: [
        {
          id: 'p-1',
          code: 'EVRIDE20',
          description: 'Giảm 20% cước chuyến đi',
          discount_type: 'PERCENT',
          discount_value: '20',
          is_active: true,
          valid_from: '2026-01-01T00:00:00Z',
          valid_to: '2027-01-01T00:00:00Z',
        },
      ],
      meta: { page: 1, page_size: 10, total: 1 },
    });
  };

  try {
    await act(async () => {
      root = TestRenderer.create(
        h(
          MemoryRouter,
          { future: routerFuture, initialEntries: ['/promotions'] },
          h(ToastProvider, null, h(CustomerPromotionsPage))
        )
      );
      await flush();
      await flush();
    });

    const text = JSON.stringify(root.toJSON());
    assert.match(text, /EVRIDE20/);
    assert.match(text, /Nhận mã/);
    assert.doesNotMatch(text, /PERCENT|GET \/api/);

    const claimBtn = root.root
      .findAllByType('button')
      .find((b) => String(b.props.className || '').includes('btn-primary'));
    assert.ok(claimBtn);

    await act(async () => {
      await claimBtn.props.onClick();
      await flush();
    });

    assert.ok(claimHeaders, 'POST claim promotion must be called');
    const headerKeys = Object.keys(claimHeaders).map((k) => k.toLowerCase());
    assert.ok(headerKeys.includes('idempotency-key'), 'Claim promotion must send Idempotency-Key');
  } finally {
    act(() => root?.unmount());
    globalThis.fetch = originalFetch;
    resetPlatformApi();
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
    for (const id of ['register-name', 'register-email', 'register-password', 'register-confirm-password']) {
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

// Migrated from HEAD's 'AdminLayout and /admin route guard...' test: the
// deleted authBridge RequireRole shim is replaced by lib/RoleGuard with the
// isStaffOrManager predicate (the same predicate App.jsx passes).
test('AdminLayout and /admin route guard remain intact without regressions from customer UI refresh', async () => {
  const originalFetch = globalThis.fetch;
  const originalDocument = globalThis.document;
  globalThis.document = {
    documentElement: {
      dataset: {},
      style: {},
      classList: { add() {}, remove() {} },
    },
    querySelector: () => null,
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
  } finally {
    act(() => root?.unmount());
    clearSession(false);
    resetPlatformApi();
    globalThis.fetch = originalFetch;
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});

// Migrated from HEAD's 'Tabs renders items prop on CustomerWalletPage,
// CustomerRentalDetailPage shows 4-step stepper, and OperationalAnalyticsPage
// shows honest unconnected status': the CustomerWalletPage portion is dropped
// with that ratified-DROP page; its Tabs items-prop assertion is preserved by
// rendering the shared Tabs component directly.
test('Tabs renders items prop, CustomerRentalDetailPage shows 4-step stepper, and OperationalAnalyticsPage renders live operations KPIs', async () => {
  const originalFetch = globalThis.fetch;
  resetPlatformApi();

  const customerGrant = {
    access_token: 'ram-token',
    session_id: 'sid-1',
    user: { id: '9', name: 'An', role: 'CUSTOMER' },
  };
  applyGrant(customerGrant, false);

  const futureExpiry = new Date(Date.now() + 20 * 60 * 1000).toISOString();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/auth/refresh')) return jsonResponse({ data: customerGrant });
    if (u.endsWith('/users/me')) return jsonResponse({ data: customerGrant.user });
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
    if (u.includes('/handovers')) {
      return jsonResponse({ data: [], meta: { page: 1, page_size: 20, total: 0 } });
    }
    if (u.includes('/stations/101')) {
      return jsonResponse({
        data: {
          id: '101',
          name: 'Trạm Bến Thành',
          address: '01 Lê Lợi, Quận 1',
          opens_at: null,
          closes_at: null,
          available_spaces: 5,
        },
      });
    }
    return jsonResponse({
      data: {
        id: '9001',
        status: 'RESERVED',
        vehicle_name: 'EV-Klara-09',
        vehicle_model_snapshot: 'VinFast Klara S',
        pickup_station_id: '101',
        created_at: '2026-11-26T10:00:00Z',
        expires_at: futureExpiry,
        first_30_minutes_price_snapshot: '25000',
        extra_minute_price_snapshot: '1000',
        deposit_amount_snapshot: '200000',
        deposit_held: '0',
      },
    });
  };

  let tabsRoot;
  let rentalRoot;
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
      rentalRoot = TestRenderer.create(
        h(
          MemoryRouter,
          { future: routerFuture, initialEntries: ['/rentals/9001'] },
          h(
            AuthProvider,
            null,
            h(
              ToastProvider,
              null,
              h(
                Routes,
                null,
                h(Route, { path: '/rentals/:rentalId', element: h(CustomerRentalDetailPage) })
              )
            )
          )
        )
      );
      opsRoot = TestRenderer.create(
        h(MemoryRouter, { future: routerFuture, initialEntries: ['/admin/reports/operations'] }, h(OperationalAnalyticsPage))
      );
      await flush();
      await flush();
      await flush();
    });

    const tabs = tabsRoot.root.findAllByProps({ role: 'tab' });
    assert.equal(tabs.length, 2, 'Tabs must render items prop tabs');

    const stepperItems = rentalRoot.root.findAll(
      (node) => node.type === 'li' && String(node.props.className || '').includes('rental-stepper-item')
    );
    assert.equal(stepperItems.length, 4, 'Rental detail must render the 4-step stepper');
    assert.match(extractVisibleText(rentalRoot.toJSON()), /Giữ xe 30 phút/);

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
    act(() => rentalRoot?.unmount());
    act(() => opsRoot?.unmount());
    clearSession(false);
    resetPlatformApi();
    globalThis.fetch = originalFetch;
  }
});

function extractVisibleText(node) {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractVisibleText).join(' ');
  return extractVisibleText(node.children);
}
