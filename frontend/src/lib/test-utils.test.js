// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  installTransport,
  makeGrant,
  makeStation,
  makeUser,
  resetWebStorage,
} from './test-utils.js';

// Wave 5 T5 condition locks: factory teeth (explicit id/handler required)
// and storage semantics of installTransport vs resetWebStorage.

afterEach(() => {
  resetWebStorage();
});

describe('factory guards', () => {
  it('makeUser throws TypeError when id is missing', () => {
    expect(() => makeUser()).toThrow(TypeError);
    expect(() => makeUser()).toThrow('makeUser requires an explicit id');
    expect(() => makeUser({})).toThrow('makeUser requires an explicit id');
  });

  it('makeUser throws TypeError when id is empty', () => {
    expect(() => makeUser({ id: '' })).toThrow(TypeError);
    expect(() => makeUser({ id: '' })).toThrow('makeUser requires an explicit id');
  });

  it('makeStation throws TypeError when id is missing', () => {
    expect(() => makeStation()).toThrow(TypeError);
    expect(() => makeStation()).toThrow('makeStation requires an explicit id');
    expect(() => makeStation({})).toThrow('makeStation requires an explicit id');
  });

  it('makeGrant throws TypeError when user is missing', () => {
    expect(() => makeGrant()).toThrow(TypeError);
    expect(() => makeGrant()).toThrow('makeGrant requires a user with an id');
    expect(() => makeGrant(null)).toThrow('makeGrant requires a user with an id');
  });

  it('makeGrant throws TypeError when user has no id', () => {
    expect(() => makeGrant({})).toThrow(TypeError);
    expect(() => makeGrant({})).toThrow('makeGrant requires a user with an id');
    expect(() => makeGrant({ id: '' })).toThrow('makeGrant requires a user with an id');
  });

  it('installTransport throws TypeError when handler is not a function', () => {
    expect(() => installTransport()).toThrow(TypeError);
    expect(() => installTransport()).toThrow('installTransport requires a handler function');
    expect(() => installTransport(null)).toThrow('installTransport requires a handler function');
    expect(() => installTransport('handler')).toThrow('installTransport requires a handler function');
  });
});

describe('storage semantics', () => {
  it('installTransport does not clear storage', () => {
    localStorage.setItem('t6-sentinel', 'local-sentinel');
    sessionStorage.setItem('t6-sentinel', 'session-sentinel');
    const transport = installTransport(async () => ({ status: 200, body: { data: null } }));
    try {
      expect(localStorage.getItem('t6-sentinel')).toBe('local-sentinel');
      expect(sessionStorage.getItem('t6-sentinel')).toBe('session-sentinel');
    } finally {
      transport.restore();
    }
  });

  it('resetWebStorage clears both storages when called', () => {
    localStorage.setItem('t6-sentinel', 'local-sentinel');
    sessionStorage.setItem('t6-sentinel', 'session-sentinel');
    resetWebStorage();
    expect(localStorage.getItem('t6-sentinel')).toBeNull();
    expect(sessionStorage.getItem('t6-sentinel')).toBeNull();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});
