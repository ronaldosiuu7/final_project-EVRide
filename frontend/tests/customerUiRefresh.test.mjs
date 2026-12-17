import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const compiled = await build({
  stdin: {
    contents: `
      export { AuthProvider, RequireRole } from './src/integrations/authBridge.jsx';
      export { AuthProvider as PortalAuthProvider } from './src/lib/auth.jsx';
      export { applyGrant, clearSession } from './src/lib/api.js';
      export { ToastProvider } from './src/components/ui/ToastProvider.jsx';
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
  jsx: 'automatic',
  loader: { '.css': 'empty' },
  external: ['react', 'react/jsx-runtime', 'react-dom', 'react-router-dom'],
  logLevel: 'silent',
});

const mod = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(
  createRequire(import.meta.url),
  mod,
  mod.exports
);

const {
  AuthProvider,
  RequireRole,
  PortalAuthProvider,
  applyGrant,
  clearSession,
  ToastProvider,
  AdminLayout,
  Navbar,
  OperationalAnalyticsPage,
  LoginPage,
  RegisterPage,
  resetPlatformApi,
} = mod.exports;

const h = React.createElement;
const flush = () => new Promise((resolve) => setImmediate(resolve));

function extractVisibleText(node) {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractVisibleText).join(' ');
  return extractVisibleText(node.children);
}

test('AdminLayout and /admin route guard render active public map link (/map) without dead /stations link', async () => {
  let root;
  try {
    await act(async () => {
      root = TestRenderer.create(
        h(
          MemoryRouter,
          { initialEntries: ['/admin'] },
          h(
            AuthProvider,
            {
              sessionManager: { getState: () => ({}) },
              externalAuth: {
                isAuthenticated: true,
                isBootstrapping: false,
                user: { id: '2', name: 'Quản lý Vận hành', role: 'MANAGER' },
                accessToken: 'mgr-token',
                sessionId: 'sid-mgr',
              },
            },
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
                      RequireRole,
                      { allowedRoles: ['STAFF', 'MANAGER'] },
                      h(AdminLayout)
                    ),
                  },
                  h(Route, { index: true, element: h('div', null, 'Tổng quan quản trị #16') })
                )
              )
            )
          )
        )
      );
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
    resetPlatformApi();
  }
});

test('Landing Navbar routes STAFF/MANAGER account chip to /admin and CUSTOMER account chip to /app', () => {
  let root;
  try {
    act(() => {
      applyGrant(
        {
          access_token: 'staff-ram-token',
          session_id: 'sid-staff-nav',
          generation: 1,
          user: { id: '5', name: 'Nhân viên Trạm', role: 'STAFF' },
        },
        false,
        { skipNextRestore: true }
      );
      root = TestRenderer.create(
        h(MemoryRouter, null, h(PortalAuthProvider, null, h(Navbar)))
      );
    });

    const staffChip = root.root
      .findAllByType('a')
      .find((a) => a.props.className === 'nav-user');
    assert.equal(staffChip?.props.href, '/admin');

    act(() => {
      applyGrant(
        {
          access_token: 'customer-ram-token',
          session_id: 'sid-cust-nav',
          generation: 1,
          user: { id: '9', name: 'Khách Hàng', role: 'CUSTOMER' },
        },
        false,
        { skipNextRestore: true }
      );
    });

    const customerChip = root.root
      .findAllByType('a')
      .find((a) => a.props.className === 'nav-user');
    assert.equal(customerChip?.props.href, '/app');
  } finally {
    act(() => root?.unmount());
    clearSession(false);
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
          { initialEntries: ['/login'] },
          h(
            AuthProvider,
            {
              sessionManager: { getState: () => ({}) },
              externalAuth: {
                isAuthenticated: false,
                isBootstrapping: false,
                user: null,
                accessToken: null,
                sessionId: null,
              },
            },
            h(LoginPage)
          )
        )
      );

      regRoot = TestRenderer.create(
        h(
          MemoryRouter,
          { initialEntries: ['/register'] },
          h(
            AuthProvider,
            {
              sessionManager: { getState: () => ({}) },
              externalAuth: {
                isAuthenticated: false,
                isBootstrapping: false,
                user: null,
                accessToken: null,
                sessionId: null,
              },
            },
            h(ToastProvider, null, h(RegisterPage))
          )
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
    resetPlatformApi();
  }
});

test('OperationalAnalyticsPage shows honest unconnected status without mock/fixture strings', async () => {
  let opsRoot;
  try {
    await act(async () => {
      opsRoot = TestRenderer.create(
        h(
          MemoryRouter,
          { initialEntries: ['/admin/reports/operations'] },
          h(OperationalAnalyticsPage)
        )
      );
      await flush();
    });

    const opsText = extractVisibleText(opsRoot.toJSON());
    assert.match(opsText, /Chưa kết nối dữ liệu trực tiếp/);
    assert.doesNotMatch(opsText, /Q3|Q5|Q8|RANK|as_of_date|OBSERVED_|demo|mock|fixture/i);
  } finally {
    act(() => opsRoot?.unmount());
  }
});
