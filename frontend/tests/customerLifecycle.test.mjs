import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';

const compiled = await build({
  stdin: {
    contents: `
      export { AuthProvider } from './src/integrations/authBridge.jsx';
      export { default as useApiQuery } from './src/hooks/useApiQuery.js';
      export { default as UserEditModal } from './src/features/users/UserEditModal.jsx';
      export { ToastProvider } from './src/components/ui/ToastProvider.jsx';
      export { configurePlatformApi, resetPlatformApi } from './src/integrations/apiClient.js';
    `,
    resolveDir: process.cwd(),
    loader: 'jsx',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  external: ['react', 'react-dom', 'react-router-dom'],
  logLevel: 'silent',
});
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(
  createRequire(import.meta.url),
  module,
  module.exports
);
const { AuthProvider, useApiQuery, UserEditModal, ToastProvider, resetPlatformApi } =
  module.exports;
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

test('account/session changes clear mounted private state; refresh retains it', async () => {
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
  const manager = { getState: () => ({}) };
  const tree = (id, sessionId, accessToken) =>
    h(
      AuthProvider,
      {
        sessionManager: manager,
        externalAuth: { user: { id, role: 'CUSTOMER' }, sessionId, accessToken },
      },
      h(PrivateState)
    );
  let root;
  try {
    await act(async () => {
      root = TestRenderer.create(tree('1', 'session-a', 'token-a'));
    });
    act(() => root.root.findByType('button').props.onClick());
    act(() => root.update(tree('1', 'session-a', 'refreshed-token')));
    assert.equal(root.root.findByType('button').children[0], 'private draft');
    act(() => root.update(tree('2', 'session-b', 'token-b')));
    assert.equal(root.root.findByType('button').children[0], 'clean');
    assert.equal(mounts, 2);
    assert.equal(cleanups, 1);
  } finally {
    act(() => root?.unmount());
    resetPlatformApi();
  }
});

test('UserEditModal updates live session user immediately when manager edits their own display name', async () => {
  const originalFetch = globalThis.fetch;
  let root;
  let syncedUser = null;
  let succeededUser = null;
  const selfManager = {
    id: '2',
    name: 'Quản lý Cũ',
    email: 'manager@evride.test',
    role: 'MANAGER',
    status: 'ACTIVE',
  };

  globalThis.fetch = async (url, options = {}) => {
    if (String(url).endsWith('/users/2') && options.method === 'PATCH') {
      const body = JSON.parse(options.body);
      return response({ ...selfManager, ...body });
    }
    return response(selfManager);
  };

  try {
    await act(async () => {
      root = TestRenderer.create(
        h(
          MemoryRouter,
          null,
          h(
            AuthProvider,
            {
              sessionManager: { getState: () => ({}) },
              externalAuth: {
                isAuthenticated: true,
                isBootstrapping: false,
                user: selfManager,
                accessToken: 'mgr-token',
                sessionId: 'sid-mgr',
                updateSessionUser: (u) => {
                  syncedUser = u;
                },
              },
            },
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

    assert.equal(syncedUser?.name, 'Quản lý Mới');
    assert.equal(succeededUser?.name, 'Quản lý Mới');
  } finally {
    act(() => root?.unmount());
    globalThis.fetch = originalFetch;
    resetPlatformApi();
  }
});
