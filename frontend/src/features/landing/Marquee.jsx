import React, { useEffect, useState } from 'react';

// Seamless loop: two identical halves ([...items, ...items]). Tiny lists
// repeat so a single half is still wider than the viewport — otherwise the
// -50% loop would reveal blank space. Longer lists get a longer cycle
// (at a roughly constant glide speed), clamped to [38s, 90s].
export function marqueeLayout(itemCount) {
  const repeats = itemCount > 0 ? Math.max(1, Math.ceil(4 / itemCount)) : 0;
  const halfCount = itemCount * repeats;
  const durationSeconds = Math.min(90, Math.max(38, halfCount * 7));
  return { repeats, halfCount, durationSeconds };
}

// Edge fade for the landing marquees: instead of covering the viewport ends
// with a mask/wash, each card fades itself out (opacity) in proportion to how
// much of it is inside the viewport, so tabs slide away/appear as a whole.
// The caller supplies `cardSelector` (its own card class) — this module does
// not know any section's class names. Returns a callback ref for the marquee
// viewport element.
const FADE_FULL_RATIO = 0.6; // fully opaque once 60% of the card is visible

function useMarqueeEdgeFade(cardSelector) {
  const [viewport, setViewport] = useState(null);

  useEffect(() => {
    if (!viewport || typeof IntersectionObserver === 'undefined') return;
    // Reduced-motion branch uses native scroll-snap instead of the glide.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const cards = viewport.querySelectorAll(cardSelector);
    const apply = (card, ratio) => {
      card.style.opacity = Math.min(1, ratio / FADE_FULL_RATIO);
      // A sliver sliding through an edge should not stay clickable; the
      // aria-hidden clone group already ignores pointer input via CSS.
      if (!card.closest('[aria-hidden="true"]')) {
        card.style.pointerEvents = ratio < 0.15 ? 'none' : '';
      }
    };

    // Paint the correct opacity on the first frame (no solid edge flash).
    const viewportRect = viewport.getBoundingClientRect();
    cards.forEach((card) => {
      const rect = card.getBoundingClientRect();
      const visible = Math.max(0, Math.min(rect.right, viewportRect.right) - Math.max(rect.left, viewportRect.left));
      apply(card, rect.width ? visible / rect.width : 0);
    });

    const observer = new IntersectionObserver(
      (entries) => entries.forEach((entry) => apply(entry.target, entry.intersectionRatio)),
      { root: viewport, threshold: Array.from({ length: 21 }, (_, i) => i * 0.05) },
    );
    cards.forEach((card) => observer.observe(card));

    return () => {
      observer.disconnect();
      cards.forEach((card) => { card.style.opacity = ''; card.style.pointerEvents = ''; });
    };
  }, [viewport, cardSelector]);

  return setViewport;
}

// One seamless marquee: owns the half-list repetition, the cycle duration,
// the base group + aria-hidden clone group markup, and the edge-fade wiring.
// Each section supplies only its items, its card rendering (`renderCard`,
// called with `isClone` for the clone half), its CSS class names, and the
// selector identifying its own cards to the edge fade.
export default function Marquee({
  items,
  renderCard,
  viewportClassName,
  trackClassName,
  groupClassName,
  cardSelector,
}) {
  const marqueeRef = useMarqueeEdgeFade(cardSelector);
  const list = Array.isArray(items) ? items : [];
  const { repeats, durationSeconds } = marqueeLayout(list.length);
  const halfItems = Array.from({ length: repeats }, () => list).flat();

  const renderGroup = (isClone) => halfItems.map((item, index) => (
    <React.Fragment key={`${item?.id ?? index}-${isClone ? 'clone' : 'base'}-${index}`}>
      {renderCard(item, isClone)}
    </React.Fragment>
  ));

  return (
    <div className={viewportClassName} ref={marqueeRef}>
      <div className={trackClassName} style={{ '--marquee-duration': `${durationSeconds}s` }}>
        {halfItems.length > 0 && (
          <div className={groupClassName}>
            {renderGroup(false)}
          </div>
        )}
        {halfItems.length > 0 && (
          <div className={groupClassName} aria-hidden="true">
            {renderGroup(true)}
          </div>
        )}
      </div>
    </div>
  );
}
