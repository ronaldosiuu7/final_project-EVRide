import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { Icon } from '../../lib/icons.jsx';
import { AsyncSection, EmptyState, Skeleton } from '../../lib/primitives.jsx';
import { FaqSourcePanel, faqSourceIdFromUrl } from '../../lib/faqSource.jsx';
import { SectionHeading } from './ui.jsx';

// Show-more list state, inlined from expandable.jsx: FaqSection is its only
// caller, so the former 14-key module interface had no second adapter to
// serve. Cards beyond the limit render only while expanded; during collapse
// they stay in the DOM for 270ms so they can fade out upward while the
// viewport scrolls smoothly back to the section head.
const FAQ_EXPAND_INITIAL_LIMIT = 6;
const FAQ_COLLAPSE_MS = 270;

function getFaqSectionScrollTop(sectionEl) {
  if (!sectionEl || typeof window === 'undefined') return 0;
  const headerHeight = document.querySelector('.site-header')?.offsetHeight || 76;
  const extraBreathingRoom = 20;
  return Math.max(0, sectionEl.getBoundingClientRect().top + window.scrollY - headerHeight - extraBreathingRoom);
}

function useFaqExpandableList(items, gridId, initialLimit = FAQ_EXPAND_INITIAL_LIMIT) {
  const list = useMemo(() => (Array.isArray(items) ? items : []), [items]);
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
        window.scrollTo({ top: getFaqSectionScrollTop(sectionRef.current), behavior: 'auto' });
        buttonRef.current?.focus({ preventScroll: true });
      });
      return;
    }
    setIsCollapsing(true);
    const targetTop = getFaqSectionScrollTop(sectionRef.current);
    window.scrollTo({ top: targetTop, behavior: 'smooth' });
    timerRef.current = setTimeout(() => {
      timerRef.current = 0;
      setExpanded(false);
      setIsCollapsing(false);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        const finalTop = getFaqSectionScrollTop(sectionRef.current);
        if (Math.abs(window.scrollY - finalTop) > 24) {
          window.scrollTo({ top: finalTop, behavior: 'smooth' });
        }
        buttonRef.current?.focus({ preventScroll: true });
      });
    }, FAQ_COLLAPSE_MS);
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
    ariaExpanded: expanded && !isCollapsing,
    toggle,
    extraItemClass,
    itemReveal,
    itemStyle,
  };
}

function FaqExpandToggle({ show, expanded, labelExpanded = expanded, gridId, buttonRef, onClick }) {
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

function FaqSource({ source }) {
  const sourceId = faqSourceIdFromUrl(source.url);
  const [open, setOpen] = useState(false);
  if (!sourceId) return null;
  return (
    <>
      <button className="faq-source" type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <Icon name="external" size={15} /> {open ? 'Ẩn nguồn' : `Xem nguồn: ${source.title}`}
      </button>
      {open && <FaqSourcePanel source={source} enabled={open} />}
    </>
  );
}

export function FaqSection() {
  const [openId, setOpenId] = useState(null);
  const faqQuery = useAsync(({ signal }) => api.faq({ signal }), []);
  const faqList = useFaqExpandableList(faqQuery.data ?? [], 'faq-list', 3);
  const itemsToRender = faqList.visibleItems;

  return (
    <section className="section faq-section" aria-label="Câu hỏi thường gặp" ref={faqList.sectionRef}>
      <div className="container faq-layout">
        <div className="faq-aside" data-reveal>
          <SectionHeading id="faq" title="Câu hỏi thường gặp" description="Giải đáp nhanh về giữ xe, cước phí, pin và quy trình trả xe." />
          <a className="btn btn-outline" href="tel:19001234"><Icon name="phone" size={17} /> Gọi hotline hỗ trợ</a>
        </div>
        <div className="faq-column">
        <div className="faq-list" id="faq-list">
          <AsyncSection
            query={faqQuery}
            skeleton={<Skeleton count={4} />}
            empty={<EmptyState title="Chưa có câu hỏi" text="Vui lòng quay lại sau." />}
          >
            {() => itemsToRender.map((item, index) => {
              const expanded = openId === item.id;
              return (
                <div
                  className={`faq-item ${expanded ? 'is-open' : ''} ${faqList.extraItemClass(index)}`}
                  key={item.id}
                  {...faqList.itemReveal(index)}
                  style={faqList.itemStyle(index, {})}
                >
                  <h3 className="faq-question-heading">
                    <button className="faq-question" type="button" aria-expanded={expanded} aria-controls={`faq-panel-${item.id}`} id={`faq-question-${item.id}`} onClick={() => setOpenId(expanded ? null : item.id)}>
                      <span>{item.question}</span>
                      <Icon name="chevronDown" size={19} />
                    </button>
                  </h3>
                  <div
                    className="faq-panel"
                    id={`faq-panel-${item.id}`}
                    role="region"
                    aria-labelledby={`faq-question-${item.id}`}
                    aria-hidden={!expanded}
                    data-open={expanded}
                    inert={expanded ? undefined : ''}
                  >
                    <div className="faq-panel-inner">
                      <p className="faq-answer">{item.answer}</p>
                      {(item.sources || []).map((source, sourceIndex) => (
                        <FaqSource key={faqSourceIdFromUrl(source.url) || `${item.id}-source-${sourceIndex}`} source={source} />
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </AsyncSection>
        </div>
        <FaqExpandToggle
          show={faqList.showMore}
          expanded={faqList.ariaExpanded}
          labelExpanded={faqList.expanded || faqList.isCollapsing}
          gridId={faqList.gridId}
          buttonRef={faqList.buttonRef}
          onClick={faqList.toggle}
        />
        </div>
      </div>
    </section>
  );
}


