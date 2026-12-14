// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDeferred, installTransport, jsonResponse, makeUser } from '../../lib/test-utils.js';
import { AuthProvider, useAuth } from '../../lib/auth.jsx';
import { PromotionsSection } from './PromotionsSection.jsx';

const USER_A = makeUser({ id: '1', name: 'An', email: 'a@b.c', role: 'CUSTOMER' });
const USER_B = makeUser({ id: '2', name: 'Bình', email: 'b@b.c', role: 'CUSTOMER' });

const promo = (id, code) => ({
  id, code, description: 'Ưu đãi', discount_type: 'PERCENTAGE', discount_value: 10, end_date: null,
});

describe('PromotionsSection owner switching', () => {
  let restoreTransport;
  let promotionsCalls;
  let promotionsB;

  let authActions;
  function AuthProbe() {
    authActions = useAuth();
    return null;
  }

  beforeAll(() => {
    localStorage.clear();
    promotionsCalls = 0;
    promotionsB = createDeferred();
    restoreTransport = installTransport(async (url, init) => {
      if (url.includes('/auth/login')) {
        const { email } = JSON.parse(init.body);
        const user = email === USER_B.email ? USER_B : USER_A;
        return jsonResponse(200, {
          data: { access_token: `tok-${user.id}`, session_id: `s-${user.id}`, user },
        });
      }
      if (url.includes('/users/me')) {
        const user = String(init.headers?.Authorization || '').includes('tok-2') ? USER_B : USER_A;
        return jsonResponse(200, { data: user });
      }
      if (url.includes('/auth/logout')) {
        return jsonResponse(200, { data: null, meta: {} });
      }
      if (url.includes('/promotions')) {
        promotionsCalls += 1;
        if (promotionsCalls === 1) return jsonResponse(200, { data: [promo('p-a', 'AAA-CODE')], meta: {} });
        return promotionsB.promise;
      }
      return jsonResponse(200, { data: null, meta: {} });
    }).restore;
  });

  afterEach(() => {
    cleanup();
  });

  afterAll(() => {
    restoreTransport();
    localStorage.clear();
  });

  it('never renders the previous user codes while the next user promotions load', async () => {
    const { container } = render(
      <AuthProvider>
        <AuthProbe />
        <PromotionsSection />
      </AuthProvider>,
    );
    await waitFor(() => expect(authActions.status).toBe('anonymous'));
    expect(container.querySelector('.promo-code')).toBeNull();

    await act(async () => { await authActions.signIn({ email: USER_A.email, password: 'secret' }); });
    await waitFor(() => expect(container.textContent).toContain('AAA-CODE'));
    expect(container.querySelector('.promo-code')?.textContent).toBe('AAA-CODE');

    await act(async () => { await authActions.signOut(); });
    await waitFor(() => expect(authActions.status).toBe('anonymous'));
    expect(container.textContent).not.toContain('AAA-CODE');

    // B signs in while the section stays mounted; B's fetch is still pending.
    await act(async () => { await authActions.signIn({ email: USER_B.email, password: 'secret' }); });
    await waitFor(() => expect(authActions.user?.id).toBe('2'));
    await waitFor(() => expect(promotionsCalls).toBe(2));
    expect(container.querySelector('.promo-code')).toBeNull();
    expect(container.textContent).not.toContain('AAA-CODE');
    expect(container.textContent).not.toContain('BBB-CODE');

    await act(async () => { promotionsB.resolve(jsonResponse(200, { data: [promo('p-b', 'BBB-CODE')], meta: {} })); });
    await waitFor(() => expect(container.textContent).toContain('BBB-CODE'));
    expect(container.textContent).not.toContain('AAA-CODE');
  });
});
