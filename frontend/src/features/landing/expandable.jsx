import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../lib/icons.jsx';

const INITIAL_LIMIT = 6;
const COLLAPSE_MS = 270;

function getSectionScrollTop(sectionEl) {
  if (!sectionEl || typeof window === 'undefined') return 0;
  const headerHeight = document.querySelector('.site-header')?.offsetHeight || 76;
  const extraBreathingRoom = 20;
  return Math.max(0, sectionEl.getBoundingClientRect().top + window.scrollY - headerHeight - extraBreathingRoom);
}

/**
 * Shared show-more state for Landing grids. Cards beyond the limit render only
 * while expanded; during collapse they stay in the DOM for 270ms so they can
 * fade out upward while the viewport scrolls smoothly back to the section head.
 */
export function useExpandableList(items, gridId, initialLimit = INITIAL_LIMIT) {
  const list = Array.isArray(items) ? items : [];
  const [expanded, setExpanded] = useState(false);
  const [isCollapsing, setIsCollapsing] = useState(false);
  const sectionRef = useRef(null);
  const buttonRef = useRef(null);
  const timerRef = useRef(0);
  const rafRef = useRef(0);

  const clearPending = useCallback(() => {
    clearTimeout(timerRef.current);
    timerRef.current = 0;
    if (typeof cancelAnimationFrame === 'function' && rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
  }, []);

  const signature = useMemo(() => list.map((item) => item?.id).join('|'), [list]);

  // A new filter/search result starts collapsed and cancels any pending collapse.
  useEffect(() => {
    clearPending();
    setExpanded(false);
    setIsCollapsing(false);
  }, [signature, clearPending]);

  useEffect(() => clearPending, [clearPending]);

  const toggle = useCallback(() => {
    clearPending();
    if (!expanded) {
      setExpanded(true);
      setIsCollapsing(false);
      return;
    }
    const reduce = typeof window !== 'undefined'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      setExpanded(false);
      setIsCollapsing(false);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        window.scrollTo({ top: getSectionScrollTop(sectionRef.current), behavior: 'auto' });
        buttonRef.current?.focus({ preventScroll: true });
      });
      return;
    }
    setIsCollapsing(true);
    const targetTop = getSectionScrollTop(sectionRef.current);
    window.scrollTo({ top: targetTop, behavior: 'smooth' });
    timerRef.current = setTimeout(() => {
      timerRef.current = 0;
      setExpanded(false);
      setIsCollapsing(false);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        const finalTop = getSectionScrollTop(sectionRef.current);
        if (Math.abs(window.scrollY - finalTop) > 24) {
          window.scrollTo({ top: finalTop, behavior: 'smooth' });
        }
        buttonRef.current?.focus({ preventScroll: true });
      });
    }, COLLAPSE_MS);
  }, [expanded, clearPending]);

  const visibleItems = expanded ? list : list.slice(0, initialLimit);

  const extraItemClass = (index) => {
    if (index < initialLimit) return '';
    if (isCollapsing) return 'is-collapsing-item';
    if (expanded) return 'is-expanding-item';
    return '';
  };

  // Newly mounted cards skip data-reveal so their own stagger animation is not hidden.
  const itemReveal = (index) => (index < initialLimit ? { 'data-reveal': '' } : {});
  const itemStyle = (index, base) => {
    if (index < initialLimit) return base;
    if (isCollapsing) {
      const fromEnd = Math.max(0, list.length - 1 - index);
      return { ...base, '--collapse-stagger': Math.min(fromEnd, 5) };
    }
    if (expanded) {
      return { ...base, '--expand-stagger': Math.min(index - initialLimit, 8) };
    }
    return base;
  };

  return {
    sectionRef,
    buttonRef,
    gridId,
    visibleItems,
    expanded,
    isCollapsing,
    showMore: list.length > initialLimit,
    remaining: Math.max(0, list.length - initialLimit),
    ariaExpanded: expanded && !isCollapsing,
    toggle,
    extraItemClass,
    itemReveal,
    itemStyle,
  };
}

export function ExpandToggle({ show, expanded, labelExpanded = expanded, gridId, buttonRef, onClick }) {
  if (!show) return null;
  return (
    <div className="section-more-wrap">
      <button
        ref={buttonRef}
        className="btn btn-outline section-more-btn"
        type="button"
        aria-expanded={expanded}
        aria-controls={gridId}
        onClick={onClick}
      >
        {labelExpanded ? 'Thu gọn' : 'Xem thêm'}
        <Icon name="chevronDown" size={17} />
      </button>
    </div>
  );
}
