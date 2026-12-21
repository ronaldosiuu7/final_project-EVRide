import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { routerFuture } from '../src/lib/routerFuture.js';

// Node's BroadcastChannel keeps the test process alive; lib/session is
// single-tab when it is absent.
delete globalThis.BroadcastChannel;

if (typeof globalThis.localStorage === 'undefined') {
  const map = new Map();
  globalThis.localStorage = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    clear: () => map.clear(),
  };
}

// Bundle JSX in memory; keep React external so renderer and components share hooks.
const compiled = await build({
  stdin: {
    contents: `
      export { AuthProvider } from './src/lib/auth.jsx';
      export { applyGrant, clearSession, getSnapshot } from './src/lib/session.js';
      export { default as UserEditModal } from './src/features/users/UserEditModal.jsx';
      export { default as useApiQuery } from './src/hooks/useApiQuery.js';
      export { ToastProvider } from './src/components/ui/ToastProvider.jsx';
      export { resetPlatformApi } from './src/integrations/apiClient.js';
    `,
    resolveDir: process.cwd(),
    loader: 'jsx',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  define: {
    'import.meta.env': '{"VITE_API_BASE_URL":"http://localhost:8000/api/v1","PROD":false,"DEV":true,"MODE":"test"}',
  },
  external: ['react', 'react-dom', 'react-router-dom'],
  logLevel: 'silent',
});
const module = { exports: {} };
new Function('require', 'module', 'exports', 'React', compiled.outputFiles[0].text)(
  createRequire(import.meta.url),
  module,
  module.exports,
  React
);
const {
  AuthProvider,
  UserEditModal,
  useApiQuery,
  ToastProvider,
  applyGrant,
  clearSession,
  getSnapshot,
  resetPlatformApi,
} = module.exports;
const h = React.createElement;
const flush = () => new Promise((resolve) => setImmediate(resolve));
const response = (data, meta = {}) =>
  new Response(JSON.stringify({ data, meta }), {
    headers: { 'content-type': 'application/json' },
  });

test('active query ends loading on synchronous failure or session abort', async () => {
  let root;
  let state;
  function Query({ fetcher }) {
    state = useApiQuery(fetcher, [fetcher]);
    return null;
  }
  try {
    const syncFailure = () => {
      throw new Error('invalid request');
    };
    await act(async () => {
      root = TestRenderer.create(h(Query, { fetcher: syncFailure }));
      await flush();
    });
    assert.equal(state.loading, false);
    assert.equal(state.error.message, 'invalid request');
    const abortFailure = () => Promise.reject(new DOMException('Session changed', 'AbortError'));
    await act(async () => {
      root.update(h(Query, { fetcher: abortFailure }));
      await flush();
    });
    assert.equal(state.loading, false);
    assert.equal(state.data, null);
  } finally {
    act(() => root?.unmount());
  }
});

test('token rotation for the same identity retains mounted private state', async () => {
  // lib/auth has no authBridge-style identity-key remount: account isolation
  // is via captureIdentity/isSameIdentity at call sites, not remounting.
  let mounts = 0;
  let cleanups = 0;
  function PrivateState() {
    const [value, setValue] = React.useState('clean');
    React.useEffect(() => {
      mounts++;
      return () => {
        cleanups++;
      };
    }, []);
    return h('button', { onClick: () => setValue('private draft') }, value);
  }
  const user = { id: '1', role: 'CUSTOMER' };
  let root;
  try {
    applyGrant({ access_token: 'token-a', session_id: 'session-a', user }, false);
    await act(async () => {
      root = TestRenderer.create(h(AuthProvider, null, h(PrivateState)));
    });
    act(() => root.root.findByType('button').props.onClick());
    await act(async () => {
      applyGrant({ access_token: 'refreshed-token', session_id: 'session-a', user }, false);
    });
    assert.equal(root.root.findByType('button').children[0], 'private draft');
    assert.equal(mounts, 1);
    assert.equal(cleanups, 0);
  } finally {
    act(() => root?.unmount());
    clearSession(false);
    resetPlatformApi();
  }
});

test('UserEditModal updates live session user immediately when manager edits their own display name', async () => {
  const originalFetch = globalThis.fetch;
  let root;
  let succeededUser = null;
  const selfManager = {
    id: '2',
    name: 'Quản lý Cũ',
    email: 'manager@evride.test',
    role: 'MANAGER',
    status: 'ACTIVE',
  };

  let currentSelf = { ...selfManager };

  globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    if (u.endsWith('/auth/refresh')) {
      return response({ access_token: 'mgr-token', session_id: 'sid-mgr', user: currentSelf });
    }
    if (u.endsWith('/users/2') && options.method === 'PATCH') {
      const body = JSON.parse(options.body);
      currentSelf = { ...currentSelf, ...body };
      return response(currentSelf);
    }
    return response(currentSelf);
  };

  try {
    applyGrant({ access_token: 'mgr-token', session_id: 'sid-mgr', user: selfManager }, false);
    await act(async () => {
      root = TestRenderer.create(
        h(
          MemoryRouter,
          { future: routerFuture },
          h(
            AuthProvider,
            null,
            h(
              ToastProvider,
              null,
              h(UserEditModal, {
                user: selfManager,
                onClose: () => {},
                onSuccess: (u) => {
                  succeededUser = u;
                },
              })
            )
          )
        )
      );
      await flush();
    });

    const nameInput = root.root.findAllByType('input').find((inp) => inp.props.value === 'Quản lý Cũ');
    act(() => nameInput.props.onChange({ target: { value: 'Quản lý Mới' } }));
    await act(async () => {
      await root.root.findByType('form').props.onSubmit({ preventDefault() {} });
      await flush();
    });

    assert.equal(getSnapshot().user?.name, 'Quản lý Mới');
    assert.equal(succeededUser?.name, 'Quản lý Mới');
  } finally {
    act(() => root?.unmount());
    globalThis.fetch = originalFetch;
    clearSession(false);
    resetPlatformApi();
  }
});
