// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Marquee, { marqueeLayout } from './Marquee.jsx';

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

function renderMarquee(items) {
  return render(
    <Marquee
      items={items}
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
  afterEach(() => cleanup());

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
