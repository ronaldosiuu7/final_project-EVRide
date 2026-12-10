// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setTransportForTests } from './api.js';
import { AuthProvider, isCustomer, isStaffOrManager, useAuth } from './auth.jsx';

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const USER = { id: '1', name: 'An', email: 'a@b.c', role: 'CUSTOMER' };

describe('role predicates', () => {
  it('isCustomer accepts only CUSTOMER users', () => {
    expect(isCustomer({ role: 'CUSTOMER' })).toBe(true);
    expect(isCustomer({ role: 'STAFF' })).toBe(false);
    expect(isCustomer({ role: 'MANAGER' })).toBe(false);
    expect(isCustomer({ role: 'ADMIN' })).toBe(false);
    expect(isCustomer({})).toBe(false);
    expect(isCustomer(null)).toBe(false);
    expect(isCustomer(undefined)).toBe(false);
  });

  it('isStaffOrManager accepts only STAFF and MANAGER users', () => {
    expect(isStaffOrManager({ role: 'STAFF' })).toBe(true);
    expect(isStaffOrManager({ role: 'MANAGER' })).toBe(true);
    expect(isStaffOrManager({ role: 'CUSTOMER' })).toBe(false);
    expect(isStaffOrManager({ role: 'ADMIN' })).toBe(false);
    expect(isStaffOrManager({})).toBe(false);
    expect(isStaffOrManager(null)).toBe(false);
    expect(isStaffOrManager(undefined)).toBe(false);
  });
});

describe('AuthProvider + useAuth', () => {
  let restoreTransport;
  let hook;

  beforeAll(() => {
    localStorage.clear();
    restoreTransport = setTransportForTests(async (url) => {
      if (url.includes('/auth/login')) {
        return json(200, { data: { access_token: 'tok', session_id: 's1', user: USER } });
      }
      if (url.includes('/users/me')) {
        return json(200, { data: USER });
      }
      return json(200, { data: null });
    });
    hook = renderHook(() => useAuth(), { wrapper: AuthProvider });
  });

  afterAll(() => {
    hook.unmount();
    restoreTransport();
  });

  it('restores to anonymous when no session exists', async () => {
    await waitFor(() => expect(hook.result.current.status).toBe('anonymous'));
    expect(hook.result.current.user).toBeNull();
  });

  it('exposes only the fields callers use', () => {
    expect(Object.keys(hook.result.current).sort()).toEqual([
      'clearNotice',
      'closeAuth',
      'modal',
      'notice',
      'openAuth',
      'returnTo',
      'setReturnTo',
      'setUser',
      'showNotice',
      'signIn',
      'signOut',
      'signUp',
      'status',
      'switchMode',
      'user',
    ]);
  });

  it('drives modal, notice and returnTo state through its actions', () => {
    const auth = () => hook.result.current;

    act(() => auth().openAuth({ mode: 'register', context: { message: 'hi' } }));
    expect(auth().modal).toEqual({ open: true, mode: 'register', context: { message: 'hi' } });

    act(() => auth().switchMode('login'));
    expect(auth().modal.mode).toBe('login');

    act(() => auth().closeAuth());
    expect(auth().modal).toMatchObject({ open: false, context: null });

    act(() => auth().showNotice('hello'));
    expect(auth().notice.text).toBe('hello');

    act(() => auth().clearNotice());
    expect(auth().notice).toBeNull();

    act(() => auth().setReturnTo('/app/rentals?vehicleId=1'));
    expect(auth().returnTo).toBe('/app/rentals?vehicleId=1');

    act(() => auth().setReturnTo(null));
    expect(auth().returnTo).toBeNull();
  });

  it('signs in through the transport seam into an authenticated user', async () => {
    await act(async () => {
      await hook.result.current.signIn({ email: 'a@b.c', password: 'secret' });
    });
    expect(hook.result.current.status).toBe('authenticated');
    expect(hook.result.current.user).toEqual(USER);
  });

  it('signs out back to anonymous with no user', async () => {
    await act(async () => {
      await hook.result.current.signOut();
    });
    expect(hook.result.current.status).toBe('anonymous');
    expect(hook.result.current.user).toBeNull();
  });
});
