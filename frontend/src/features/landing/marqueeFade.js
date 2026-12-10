import { useEffect, useState } from 'react';

// Edge fade for the landing marquees: instead of covering the viewport ends
// with a mask/wash, each card fades itself out (opacity) in proportion to how
// much of it is inside the viewport, so tabs slide away/appear as a whole.
// Returns a callback ref for the marquee viewport element.
const FADE_FULL_RATIO = 0.6; // fully opaque once 60% of the card is visible

export function useMarqueeEdgeFade() {
  const [viewport, setViewport] = useState(null);

  useEffect(() => {
    if (!viewport || typeof IntersectionObserver === 'undefined') return;
    // Reduced-motion branch uses native scroll-snap instead of the glide.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const cards = viewport.querySelectorAll('.vehicles-marquee-card, .stations-marquee-card');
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
  }, [viewport]);

  return setViewport;
}
