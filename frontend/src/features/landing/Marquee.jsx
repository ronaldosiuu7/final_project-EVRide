import React, { useEffect, useId, useRef, useState } from 'react';
import { usePrefersReducedMotion } from '../../lib/hooks.js';

const compactQuery = '(max-width: 1024px), (hover: none) and (pointer: coarse) and (max-width: 1366px)';
const previewCount = 3;

// Duplicate items so the -50% loop never exposes blank space; clamp cycle to 38-90s.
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
  filtered = false,
  renderCard,
  viewportClassName,
  trackClassName,
  groupClassName,
  cardSelector,
}) {
  const marqueeRef = useMarqueeEdgeFade(cardSelector);
  const reducedMotion = usePrefersReducedMotion();
  const [compact, setCompact] = useState(() => window.matchMedia?.(compactQuery).matches ?? false);
  const [expanded, setExpanded] = useState(false);
  const [columns, setColumns] = useState(1);
  const gridId = useId();
  const gridRef = useRef(null);
  useEffect(() => {
    const media = window.matchMedia?.(compactQuery);
    if (!media) return;
    const update = () => setCompact(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  const list = Array.isArray(items) ? items : [];
  const animated = compact && !filtered && !reducedMotion && !expanded && list.length > previewCount;

  useEffect(() => {
    if (!animated) return undefined;
    const el = gridRef.current;
    if (!el) return undefined;
    const measure = () => {
      // Match the compact grid's 320px minimum card width and 12px gap.
      const count = Math.floor((el.clientWidth + 12) / (320 + 12));
      setColumns(Math.max(1, Math.min(count, Math.floor(list.length / previewCount))));
      for (const batch of el.querySelectorAll('.catalog-batch:first-child')) {
        const row = batch.getBoundingClientRect().height / batch.childElementCount;
        if (row) batch.closest('.catalog-lane').style.height = `${row * previewCount - 12}px`;
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.querySelectorAll('.catalog-batch:first-child').forEach(batch => observer.observe(batch));
    // Only cards whose midpoint is inside the lane are visible during a handoff.
    const fades = [];
    if (typeof IntersectionObserver !== 'undefined') {
      el.querySelectorAll('.catalog-lane').forEach(lane => {
        const fade = new IntersectionObserver(entries => {
          for (const { target, intersectionRatio } of entries) {
            target.classList.toggle('is-outside', intersectionRatio < 0.5);
          }
        }, { root: lane, threshold: 0.5 });
        lane.querySelectorAll(cardSelector).forEach(card => fade.observe(card));
        fades.push(fade);
      });
    }
    return () => {
      observer.disconnect();
      fades.forEach(fade => fade.disconnect());
    };
  }, [animated, items, list.length, columns, cardSelector]);

  if (compact || filtered) {
    const more = compact && list.length > previewCount;
    const visible = more && !expanded ? list.slice(0, previewCount) : list;
    const lanes = animated ? Array.from({ length: columns }, () => []) : [];
    if (animated) list.forEach((item, index) => lanes[index % columns].push(item));
    const cards = (items, clone = false) => items.map(item => (
      <React.Fragment key={item.id}>{renderCard(item, clone)}</React.Fragment>
    ));
    return (
      <>
        <div
          className={`catalog-grid${compact ? ' is-compact' : ''}${animated ? ' is-vertical' : ''}`}
          id={gridId}
          ref={gridRef}
          style={animated ? { '--columns': columns } : undefined}
        >
          {animated ? lanes.map((lane, index) => (
            <div className="catalog-lane" key={index}>
              <div className="catalog-reel" style={{ '--duration': `${lane.length * (6 + index)}s` }}>
                <div className="catalog-batch">{cards(lane)}</div>
                <div className="catalog-batch" aria-hidden="true">{cards(lane, true)}</div>
              </div>
            </div>
          )) : cards(visible)}
        </div>
        {more && (
          <div className="section-more-wrap">
            <button
              type="button" className="btn btn-outline section-more-btn"
              aria-expanded={expanded} aria-controls={gridId}
              onClick={() => {
                if (expanded) gridRef.current.scrollIntoView({ block: 'start' });
                setExpanded(!expanded);
              }}
            >
              {expanded ? 'Thu gọn' : animated ? `Xem tất cả (${list.length})` : `Xem thêm (${list.length - previewCount})`}
            </button>
          </div>
        )}
      </>
    );
  }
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
