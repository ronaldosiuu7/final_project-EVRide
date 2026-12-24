// Test-only helpers for the Wave 5 recorder migration.
// Recorder-only: HTTP handlers stay in each test file; this module records
// calls and normalizes handler output, nothing more.
// Production code must never import this file.
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { routerFuture } from './routerFuture.js';
import { render } from '@testing-library/react';
import { setTransportForTests } from './api.js';
import { AuthProvider } from './auth.jsx';

export function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function installTransport(handler) {
  if (typeof handler !== 'function') {
    throw new TypeError('installTransport requires a handler function');
  }
  const calls = [];
  const restore = setTransportForTests(async (url, init) => {
    calls.push({ url, init });
    const out = await handler(url, init);
    return out instanceof Response ? out : jsonResponse(out.status, out.body);
  });
  return { calls, restore, reset: () => { calls.length = 0; } };
}

export function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function resetWebStorage() {
  localStorage.clear();
  sessionStorage.clear();
}

// renderWithAuth: MemoryRouter > AuthProvider > ui, nothing else
// (no Routes, no bundled probe, no implicit assertions).
export function renderWithAuth(ui, { route = '/' } = {}) {
  return render(
    createElement(MemoryRouter, { future: routerFuture, initialEntries: [route] }, createElement(AuthProvider, null, ui)),
  );
}

// Fixture factories: build plain data only. Handlers wrap it into responses;
// factories never return a Response and never choose a status/body.
export function makeUser({ id, role = 'CUSTOMER', ...fields } = {}) {
  if (id === undefined || id === null || String(id) === '') {
    throw new TypeError('makeUser requires an explicit id');
  }
  return { id: String(id), role, ...fields };
}

export function makeGrant(user, { accessToken, sessionId } = {}) {
  if (!user || user.id === undefined || user.id === null || String(user.id) === '') {
    throw new TypeError('makeGrant requires a user with an id');
  }
  return {
    access_token: accessToken ?? `tok-${user.id}`,
    session_id: sessionId ?? `s-${user.id}`,
    user,
  };
}

export function makeStation(overrides = {}) {
  if (!overrides || overrides.id === undefined || overrides.id === null || String(overrides.id) === '') {
    throw new TypeError('makeStation requires an explicit id');
  }
  return {
    name: '',
    status: 'AVAILABLE',
    capacity: 0,
    available_spaces: 0,
    available_vehicle_count: 0,
    ...overrides,
  };
}
