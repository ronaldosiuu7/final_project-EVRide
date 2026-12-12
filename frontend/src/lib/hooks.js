import { useEffect, useState } from 'react';

export function useDebouncedValue(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function useReveal() {
  useEffect(() => {
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.setAttribute('data-revealed', '');
          observer.unobserve(entry.target);
        }
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.01 });

    const observeNew = () => {
      const elements = document.querySelectorAll('[data-reveal]:not([data-revealed])');
      elements.forEach((element) => {
        if (observer) observer.observe(element);
        else element.setAttribute('data-revealed', '');
      });
    };

    // Let the browser paint the hidden frame before the observer reveals anything.
    let initRaf2 = 0;
    const initRaf1 = requestAnimationFrame(() => { initRaf2 = requestAnimationFrame(observeNew); });
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; observeNew(); });
    };
    // Sections may mount after async data arrives (or after auth state changes).
    const mutations = new MutationObserver(schedule);
    mutations.observe(document.querySelector('.landing') || document.body, { childList: true, subtree: true });

    return () => {
      cancelAnimationFrame(initRaf1);
      if (initRaf2) cancelAnimationFrame(initRaf2);
      if (frame) cancelAnimationFrame(frame);
      observer?.disconnect();
      mutations.disconnect();
    };
  }, []);
}
