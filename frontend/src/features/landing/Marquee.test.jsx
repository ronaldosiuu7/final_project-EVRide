// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Marquee, { marqueeLayout } from './Marquee.jsx';

function stubMatchMedia({ compact = false, reducedMotion = false } = {}) {
  vi.stubGlobal('matchMedia', (query) => ({
    matches: query.includes('prefers-reduced-motion') ? reducedMotion : compact,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

function stubResizeObserver() {
  let resize;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  return {
    trigger(target, width) {
      Object.defineProperty(target, 'clientWidth', { configurable: true, value: width });
      act(() => resize());
    },
  };
}

describe('marqueeLayout (pure repeat + duration math)', () => {
  it.each([
    // [itemCount, repeats, halfCount, durationSeconds]
    [0, 0, 0, 38],
    [1, 4, 4, 38],
    [2, 2, 4, 38],
    [3, 2, 6, 42],
    [4, 1, 4, 38],
    [5, 1, 5, 38],
    [6, 1, 6, 42],
    [8, 1, 8, 56],
    [12, 1, 12, 84],
    [13, 1, 13, 90],
    [20, 1, 20, 90],
  ])('count %i -> repeats %i, half %i, duration %is', (count, repeats, halfCount, durationSeconds) => {
    expect(marqueeLayout(count)).toEqual({ repeats, halfCount, durationSeconds });
  });

  it('clamps duration at 38s below and 90s above', () => {
    expect(marqueeLayout(1).durationSeconds).toBe(38); // 4 * 7 = 28 -> 38
    expect(marqueeLayout(100).durationSeconds).toBe(90); // 100 * 7 = 700 -> 90
  });
});

function renderMarquee(items, filtered = false) {
  return render(
    <Marquee
      items={items}
      filtered={filtered}
      viewportClassName="test-marquee"
      trackClassName="test-marquee-track"
      groupClassName="test-marquee-group"
      cardSelector=".test-marquee-card"
      renderCard={(item, isClone) => (
        <div className="test-marquee-card" data-id={item.id} data-clone={String(isClone)} />
      )}
    />,
  );
}

describe('Marquee (component)', () => {
  beforeEach(() => {
    stubMatchMedia();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders a single search match without clones or an animated track', () => {
    const { container } = renderMarquee([{ id: 1 }], true);
    expect(container.querySelectorAll('.test-marquee-card')).toHaveLength(1);
    expect(container.querySelector('.test-marquee-track')).toBeNull();
  });

  it('expands the compact static preview without duplicating items', () => {
    stubMatchMedia({ compact: true, reducedMotion: true });
    const { container, getByRole } = renderMarquee(Array.from({ length: 7 }, (_, id) => ({ id })));
    expect(container.querySelectorAll('.test-marquee-card')).toHaveLength(3);
    fireEvent.click(getByRole('button', { name: 'Xem thêm (4)' }));
    expect(container.querySelectorAll('.test-marquee-card')).toHaveLength(7);
    expect(getByRole('button', { name: 'Thu gọn' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('shows a static 3-item preview for filtered results and expands on demand', () => {
    stubMatchMedia({ compact: true, reducedMotion: false });
    const { container, getByRole } = renderMarquee(Array.from({ length: 7 }, (_, id) => ({ id })), true);
    expect(container.querySelector('.catalog-grid')).toBeTruthy();
    expect(container.querySelector('.catalog-lane')).toBeNull();
    expect(container.querySelectorAll('.test-marquee-card')).toHaveLength(3);
    fireEvent.click(getByRole('button', { name: 'Xem thêm (4)' }));
    expect(container.querySelectorAll('.test-marquee-card')).toHaveLength(7);
  });

  it('renders compact unfiltered marquee in one vertical lane by default', () => {
    stubMatchMedia({ compact: true, reducedMotion: false });
    stubResizeObserver();
    const { container, getByRole } = renderMarquee(Array.from({ length: 7 }, (_, id) => ({ id: id + 1 })));

    const grid = container.querySelector('.catalog-grid.is-compact.is-vertical');
    expect(grid).toBeTruthy();
    const lanes = grid.querySelectorAll('.catalog-lane');
    expect(lanes).toHaveLength(1);

    const reel = lanes[0].querySelector('.catalog-reel');
    expect(reel).toBeTruthy();
    const batches = reel.querySelectorAll('.catalog-batch');
    expect(batches).toHaveLength(2);
    expect(batches[0].hasAttribute('aria-hidden')).toBe(false);
    expect(batches[1].getAttribute('aria-hidden')).toBe('true');

    const baseCards = batches[0].querySelectorAll('.test-marquee-card');
    expect(baseCards).toHaveLength(7);
    expect([...baseCards].map((card) => card.dataset.id).sort()).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    const cloneCards = batches[1].querySelectorAll('.test-marquee-card');
    expect(cloneCards).toHaveLength(7);
    expect([...cloneCards].every((card) => card.dataset.clone === 'true')).toBe(true);

    fireEvent.click(getByRole('button', { name: 'Xem tất cả (7)' }));
    expect(container.querySelector('.catalog-reel')).toBeNull();
    expect(container.querySelectorAll('.test-marquee-card')).toHaveLength(7);
    expect(new Set([...container.querySelectorAll('.test-marquee-card')].map((card) => card.dataset.id)).size).toBe(7);
  });

  it('uses two lanes at ResizeObserver width 720 with each item once in base groups', () => {
    stubMatchMedia({ compact: true, reducedMotion: false });
    const resizeObserver = stubResizeObserver();
    const { container } = renderMarquee(Array.from({ length: 7 }, (_, id) => ({ id: id + 1 })));

    const grid = container.querySelector('.catalog-grid.is-compact.is-vertical');
    expect(grid).toBeTruthy();
    resizeObserver.trigger(grid, 720);

    const lanes = container.querySelectorAll('.catalog-lane');
    expect(lanes).toHaveLength(2);
    lanes.forEach((lane) => {
      expect(lane.querySelector('.catalog-reel')).toBeTruthy();
      const batches = lane.querySelectorAll('.catalog-batch');
      expect(batches).toHaveLength(2);
      expect(batches[0].hasAttribute('aria-hidden')).toBe(false);
      expect(batches[1].getAttribute('aria-hidden')).toBe('true');
    });

    const baseCards = [...container.querySelectorAll('.catalog-batch:not([aria-hidden="true"]) .test-marquee-card')];
    expect(baseCards).toHaveLength(7);
    expect([...baseCards].map((card) => card.dataset.id).sort()).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(new Set(baseCards.map((card) => card.dataset.id)).size).toBe(7);
  });

  it('renders a base group and an aria-hidden clone group with caller class names', () => {
    const { container } = renderMarquee([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }]);

    expect(container.querySelector('.test-marquee')).toBeTruthy();
    const track = container.querySelector('.test-marquee-track');
    expect(track).toBeTruthy();
    expect(track.style.getPropertyValue('--marquee-duration')).toBe('42s');

    const groups = container.querySelectorAll('.test-marquee-group');
    expect(groups).toHaveLength(2);
    expect(groups[0].hasAttribute('aria-hidden')).toBe(false);
    expect(groups[1].getAttribute('aria-hidden')).toBe('true');

    const baseCards = groups[0].querySelectorAll('.test-marquee-card');
    const cloneCards = groups[1].querySelectorAll('.test-marquee-card');
    expect(baseCards).toHaveLength(6);
    expect(cloneCards).toHaveLength(6);
    expect([...baseCards].every((card) => card.dataset.clone === 'false')).toBe(true);
    expect([...cloneCards].every((card) => card.dataset.clone === 'true')).toBe(true);
    expect([...cloneCards].map((card) => card.dataset.id)).toEqual(['1', '2', '3', '4', '5', '6']);
  });

  it('repeats a single item so one half holds four cards', () => {
    const { container } = renderMarquee([{ id: 7 }]);

    const groups = container.querySelectorAll('.test-marquee-group');
    expect(groups).toHaveLength(2);
    expect(container.querySelectorAll('.test-marquee-card')).toHaveLength(8);
    expect(container.querySelector('.test-marquee-track').style.getPropertyValue('--marquee-duration')).toBe('38s');
  });

  it('renders the viewport and track with no groups for an empty list', () => {
    const { container } = renderMarquee([]);

    expect(container.querySelector('.test-marquee')).toBeTruthy();
    expect(container.querySelector('.test-marquee-track')).toBeTruthy();
    expect(container.querySelectorAll('.test-marquee-group')).toHaveLength(0);
    expect(container.querySelectorAll('.test-marquee-card')).toHaveLength(0);
  });
});
