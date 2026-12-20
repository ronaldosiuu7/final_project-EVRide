// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { routerFuture } from '../../lib/routerFuture.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferred, installTransport, jsonResponse, makeUser } from '../../lib/test-utils.js';
import { AuthProvider, useAuth } from '../../lib/auth.jsx';
import { PromotionsSection } from './PromotionsSection.jsx';
import { FaqSection } from './FaqSection.jsx';
import { HowSection } from './HowSection.jsx';
import { LandingClosingFooter } from './ClosingFooter.jsx';

const USER_A = makeUser({ id: '1', name: 'An', email: 'a@b.c', role: 'CUSTOMER' });
const USER_B = makeUser({ id: '2', name: 'Bình', email: 'b@b.c', role: 'CUSTOMER' });

const promo = (id, code) => ({
  id, code, description: 'Ưu đãi', discount_type: 'PERCENTAGE', discount_value: 10, end_date: null,
});

describe('HowSection', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('cycles every three seconds with the matching preview and restarts after manual selection', () => {
    const { container } = render(<HowSection />);
    const steps = screen.getAllByRole('button', { pressed: false });
    const active = () => screen.getByRole('button', { pressed: true });
    const first = active();
    for (const [index, step] of [first, ...steps, first].entries()) {
      if (index) act(() => vi.advanceTimersByTime(3000));
      expect(active()).toBe(step);
      expect(container.querySelectorAll('.walk-panel')[index % 3].getAttribute('aria-hidden')).toBe('false');
    }
    act(() => vi.advanceTimersByTime(1500));
    fireEvent.click(steps[1]);
    act(() => vi.advanceTimersByTime(2999));
    expect(active()).toBe(steps[1]);
    act(() => vi.advanceTimersByTime(1));
    expect(active()).toBe(first);
  });

  it('keeps manual selection available without autoplay under reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    render(<HowSection />);
    const second = screen.getByRole('button', { name: /Quét mã/ });
    fireEvent.click(second);
    act(() => vi.advanceTimersByTime(10000));
    expect(second.getAttribute('aria-pressed')).toBe('true');
  });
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

describe('PromotionsSection guest banner', () => {
  let restoreTransport;
  let newAuthActions;

  function Probe() {
    newAuthActions = useAuth();
    return null;
  }

  beforeAll(() => {
    localStorage.clear();
    restoreTransport = installTransport(async (url) => {
      if (url.includes('/users/me')) {
        return jsonResponse(401, { error: { code: 'UNAUTHENTICATED', message: 'no session' } });
      }
      return jsonResponse(200, { data: null, meta: {} });
    }).restore;
  });

  afterEach(() => cleanup());

  afterAll(() => {
    restoreTransport();
    localStorage.clear();
  });

  it('shows the compact login banner instead of codes and opens login from the CTA', async () => {
    const { container } = render(
      <AuthProvider>
        <Probe />
        <PromotionsSection />
      </AuthProvider>,
    );
    await waitFor(() => expect(newAuthActions.status).toBe('anonymous'));

    expect(container.querySelector('section.promo-section')).not.toBeNull();
    const intro = container.querySelector('.promo-intro');
    expect(intro).not.toBeNull();
    expect(container.querySelector('.promo-code')).toBeNull();

    const cta = intro.querySelector('button.btn');
    expect(cta).not.toBeNull();
    fireEvent.click(cta);
    expect(newAuthActions.modal.open).toBe(true);
    expect(newAuthActions.modal.mode).toBe('login');
  });
});

const FAQ_FIXTURE = [1, 2, 3, 4, 5].map((n) => ({
  id: `q${n}`,
  question: `Câu hỏi ${n}`,
  answer: `Trả lời ${n}`,
  sources: [],
}));

describe('FaqSection accordion', () => {
  let restoreTransport;
  let reduceMotion = false;

  beforeAll(() => {
    restoreTransport = installTransport(async (url) => {
      if (url.includes('/faq')) return jsonResponse(200, { data: FAQ_FIXTURE, meta: {} });
      return jsonResponse(200, { data: null, meta: {} });
    }).restore;
  });

  beforeEach(() => {
    reduceMotion = false;
    window.scrollTo = vi.fn();
    window.requestAnimationFrame = (cb) => { cb(0); return 1; };
    window.cancelAnimationFrame = vi.fn();
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: reduceMotion && query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  });

  afterEach(() => cleanup());
  afterAll(() => restoreTransport());

  async function renderFaq() {
    const utils = render(<FaqSection />);
    await waitFor(() => expect(utils.container.querySelectorAll('.faq-item')).toHaveLength(3));
    return utils;
  }

  it('renders each question as a button wired to its panel', async () => {
    const { container } = await renderFaq();
    const buttons = [...container.querySelectorAll('.faq-question')];
    expect(buttons).toHaveLength(3);

    for (const button of buttons) {
      expect(button.tagName).toBe('BUTTON');
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(button.parentElement.tagName).toBe('H3');
      const panel = container.querySelector(`#${button.getAttribute('aria-controls')}`);
      expect(panel).not.toBeNull();
      expect(panel.getAttribute('role')).toBe('region');
      expect(panel.getAttribute('aria-labelledby')).toBe(button.id);
      expect(panel.getAttribute('aria-hidden')).toBe('true');
      expect(panel.hasAttribute('inert')).toBe(true);
    }
  });

  it('opens one panel at a time and closes it on second click', async () => {
    const { container } = await renderFaq();
    const buttons = [...container.querySelectorAll('.faq-question')];

    fireEvent.click(buttons[0]);
    let panels = [...container.querySelectorAll('.faq-panel')];
    expect(buttons[0].getAttribute('aria-expanded')).toBe('true');
    expect(panels[0].getAttribute('data-open')).toBe('true');
    expect(panels[0].getAttribute('aria-hidden')).toBe('false');
    expect(panels[0].hasAttribute('inert')).toBe(false);

    fireEvent.click(buttons[1]);
    panels = [...container.querySelectorAll('.faq-panel')];
    expect(buttons[0].getAttribute('aria-expanded')).toBe('false');
    expect(panels[0].getAttribute('data-open')).toBe('false');
    expect(buttons[1].getAttribute('aria-expanded')).toBe('true');
    expect(panels[1].getAttribute('data-open')).toBe('true');

    fireEvent.click(buttons[1]);
    expect(buttons[1].getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelectorAll('.faq-panel[data-open="true"]')).toHaveLength(0);
  });

  it('keeps show-more and collapse behavior, keeping extra cards for the 270ms collapse window', async () => {
    const { container } = await renderFaq();
    const toggle = container.querySelector('.section-more-btn');
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toContain('Xem thêm');

    fireEvent.click(toggle);
    await waitFor(() => expect(container.querySelectorAll('.faq-item')).toHaveLength(5));
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.textContent).toContain('Thu gọn');

    fireEvent.click(toggle);
    // Extra cards stay mounted while collapsing, then unmount after FAQ_COLLAPSE_MS.
    expect(container.querySelectorAll('.faq-item')).toHaveLength(5);
    expect(container.querySelectorAll('.is-collapsing-item').length).toBeGreaterThan(0);
    await waitFor(() => expect(container.querySelectorAll('.faq-item')).toHaveLength(3), { timeout: 1500 });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toContain('Xem thêm');
    expect(document.activeElement).toBe(toggle);
  });

  it('collapses immediately under reduced motion and returns focus to the toggle', async () => {
    const { container } = await renderFaq();
    const toggle = container.querySelector('.section-more-btn');
    fireEvent.click(toggle);
    await waitFor(() => expect(container.querySelectorAll('.faq-item')).toHaveLength(5));

    reduceMotion = true;
    fireEvent.click(toggle);
    await waitFor(() => expect(container.querySelectorAll('.faq-item')).toHaveLength(3));
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
    expect(window.scrollTo).toHaveBeenCalled();
  });
});

describe('LandingClosingFooter', () => {
  let restoreTransport;

  beforeAll(() => {
    localStorage.clear();
    restoreTransport = installTransport(async (url) => {
      if (url.includes('/users/me')) {
        return jsonResponse(401, { error: { code: 'UNAUTHENTICATED', message: 'no session' } });
      }
      return jsonResponse(200, { data: null, meta: {} });
    }).restore;
  });

  afterEach(() => cleanup());

  afterAll(() => {
    restoreTransport();
    localStorage.clear();
  });

  function renderFooter() {
    return render(
      <AuthProvider>
        <MemoryRouter future={routerFuture}>
          <LandingClosingFooter />
        </MemoryRouter>
      </AuthProvider>,
    );
  }

  it('keeps the "Tìm trạm xe" CTA link to /map and renders the decorative pixel city', async () => {
    const { container } = renderFooter();
    await screen.findByRole('button', { name: 'Đăng nhập' });

    const cta = container.querySelector('a.landing-closing-btn');
    expect(cta).not.toBeNull();
    expect(cta.getAttribute('href')).toBe('/map');
    expect(cta.getAttribute('aria-label')).toBe('Tìm trạm xe');

    const city = container.querySelector('.landing-closing-city');
    expect(city).not.toBeNull();
    expect(city.getAttribute('aria-hidden')).toBe('true');
    const svg = city.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg.querySelectorAll('rect').length).toBeGreaterThan(40);

    expect(container.querySelector('a.brand')?.getAttribute('href')).toBe('#top');
    const mapLinks = [...container.querySelectorAll('.landing-closing-col a')]
      .filter((link) => link.getAttribute('href') === '/map');
    expect(mapLinks.length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.landing-closing-legal details')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Đăng nhập' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Đăng ký' })).not.toBeNull();
  });
});
