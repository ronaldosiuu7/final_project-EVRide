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

// Bundle JSX in memory; keep React external so renderer and components share hooks.
const compiled = await build({
  stdin: { contents: `
    export { AuthProvider } from './src/lib/auth.jsx';
    export { applyGrant, clearSession, getSnapshot } from './src/lib/session.js';
    export { default as Quote } from './src/features/rentals/CustomerReturnQuoteSection.jsx';
    export { default as useApiQuery } from './src/hooks/useApiQuery.js';
    export { ToastProvider } from './src/components/ui/ToastProvider.jsx';
    export { resetPlatformApi } from './src/integrations/apiClient.js';
  `, resolveDir: process.cwd(), loader: 'jsx' },
  bundle: true, write: false, platform: 'node', format: 'cjs',
  define: { 'import.meta.env': '{"VITE_API_BASE_URL":"http://localhost:8000/api/v1","PROD":false,"DEV":true,"MODE":"test"}' },
  external: ['react', 'react-dom', 'react-router-dom'], logLevel: 'silent',
});
const module = { exports: {} };
new Function('require', 'module', 'exports', 'React', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports, React);
const { AuthProvider, Quote, useApiQuery, ToastProvider, applyGrant, clearSession, getSnapshot, resetPlatformApi } = module.exports;
const h = React.createElement;
const flush = () => new Promise((resolve) => setImmediate(resolve));
const response = (data, meta = {}) => new Response(JSON.stringify({ data, meta }), { headers: { 'content-type': 'application/json' } });

test('active query ends loading on synchronous failure or session abort', async () => {
  let root;
  let state;
  function Query({ fetcher }) { state = useApiQuery(fetcher, [fetcher]); return null; }
  try {
    const syncFailure = () => { throw new Error('invalid request'); };
    await act(async () => { root = TestRenderer.create(h(Query, { fetcher: syncFailure })); await flush(); });
    assert.equal(state.loading, false);
    assert.equal(state.error.message, 'invalid request');
    const abortFailure = () => Promise.reject(new DOMException('Session changed', 'AbortError'));
    await act(async () => { root.update(h(Query, { fetcher: abortFailure })); await flush(); });
    assert.equal(state.loading, false);
    assert.equal(state.data, null);
  } finally { act(() => root?.unmount()); }
});

test('token rotation for the same identity retains mounted private state', async () => {
  // lib/auth has no authBridge-style identity-key remount: account isolation
  // is via captureIdentity/isSameIdentity at call sites, not remounting.
  let mounts = 0;
  let cleanups = 0;
  function PrivateState() {
    const [value, setValue] = React.useState('clean');
    React.useEffect(() => { mounts++; return () => { cleanups++; }; }, []);
    return h('button', { onClick: () => setValue('private draft') }, value);
  }
  const user = { id: '1', role: 'CUSTOMER' };
  let root;
  try {
    applyGrant({ access_token: 'token-a', session_id: 'session-a', user }, false);
    await act(async () => { root = TestRenderer.create(h(AuthProvider, null, h(PrivateState))); });
    act(() => root.root.findByType('button').props.onClick());
    await act(async () => {
      applyGrant({ access_token: 'refreshed-token', session_id: 'session-a', user }, false);
    });
    assert.equal(root.root.findByType('button').children[0], 'private draft');
    assert.equal(mounts, 1);
    assert.equal(cleanups, 0);
  } finally { act(() => root?.unmount()); clearSession(false); resetPlatformApi(); }
});

test('quote countdown advances and promotion changes invalidate previous quote', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalNow = Date.now;
  let now = Date.parse('2026-11-25T10:00:00Z');
  let tick;
  let root;
  Date.now = () => now;
  globalThis.window = { setInterval: (fn) => { tick = fn; return 1; }, clearInterval: () => { tick = null; } };
  resetPlatformApi();
  applyGrant({ access_token: 'test-token', session_id: 'test-session', user: { id: '1', role: 'CUSTOMER' } }, false);
  globalThis.fetch = async (url) => String(url).includes('return-quote')
    ? response({ quote_expires_at: '2026-11-25T10:10:00Z', total_amount: '12345.00' }, { server_time: '2026-11-25T10:00:00Z' })
    : response([]);
  try {
    await act(async () => { root = TestRenderer.create(h(MemoryRouter, { future: routerFuture }, h(Quote, { rental: { id: '1', status: 'RETURN_PENDING', actual_return_station_id: '2' } }))); await flush(); });
    const button = root.root.findByType('button');
    await act(async () => { await button.props.onClick(); });
    assert.match(JSON.stringify(root.toJSON()), /10:00/);
    now += 61000;
    act(() => tick());
    assert.match(JSON.stringify(root.toJSON()), /08:59/);
    act(() => root.root.findByType('input').props.onChange({ target: { value: 'NEWCODE' } }));
    assert.doesNotMatch(JSON.stringify(root.toJSON()), /12\.345/);
  } finally {
    act(() => root?.unmount()); globalThis.fetch = originalFetch; globalThis.window = originalWindow; Date.now = originalNow; resetPlatformApi();
  }
});
