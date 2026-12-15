import { useCallback, useEffect, useRef, useState } from 'react';

export function useDebouncedValue(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

// ⌘K / Ctrl+K focuses the element behind the ref (search boxes advertise
// the shortcut with a kbd hint). One implementation for every surface that
// currently hand-listens: navbar search, customer map search. The ref may
// hold a single element or an array of candidate elements (e.g. desktop
// bar + mobile drawer inputs) — the first visible one wins.
export function useModKeyFocus(ref) {
  useEffect(() => {
    const onKeyDown = (event) => {
      if (!event.metaKey && !event.ctrlKey) return;
      if (event.key.toLowerCase() !== 'k') return;
      const current = ref.current;
      const target = Array.isArray(current)
        ? current.find((el) => el && el.getClientRects().length > 0)
        : current;
      if (!target) return;
      event.preventDefault();
      target.focus();
      target.select?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [ref]);
}

// Live reduced-motion state: an OS toggle mid-session applies at once
// (a mount-time snapshot would ignore it until remount).
export function usePrefersReducedMotion() {
  const [reducedMotion, setReducedMotion] = useState(
    () => typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event) => setReducedMotion(event.matches);
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, []);
  return reducedMotion;
}

const SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

// Text-scramble effect (Motion Primitives defaults: 40ms/step, 20 frames):
// reveals the text left-to-right with random chars ahead of the front.
// Array.from iterates code points, so Vietnamese diacritics never split.
// `start()` replays the scramble; it locks to the final text and cleans up
// on unmount. Callers gate on reduced-motion themselves.
export function useScramble(text, { speedMs = 40, frames = 20 } = {}) {
  const [current, setCurrent] = useState(text);
  const timerRef = useRef(null);
  const frameRef = useRef(0);

  useEffect(() => { setCurrent(text); }, [text]);

  const start = useCallback(() => {
    if (timerRef.current !== null) return;
    frameRef.current = 0;
    timerRef.current = window.setInterval(() => {
      frameRef.current += 1;
      if (frameRef.current >= frames) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
        setCurrent(text);
        return;
      }
      const chars = Array.from(text);
      const progress = frameRef.current / frames;
      setCurrent(chars.map((ch, i) => {
        if (ch === ' ') return ' ';
        if (progress * chars.length > i) return ch;
        return SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)];
      }).join(''));
    }, speedMs);
  }, [text, speedMs, frames]);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
  }, []);

  return { text: current, start };
}
