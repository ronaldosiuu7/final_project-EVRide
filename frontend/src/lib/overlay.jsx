import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '../styles/overlay.css';

let scrollLockCount = 0;
let savedOverflow = '';
let savedPaddingRight = '';
const overlayStack = [];
const stackListeners = new Set();
let overlaySeq = 0;

// Unmount delay after close starts: just under the panel/backdrop fade
// transitions in overlay.css (.overlay-panel 220/280ms, backdrop 220ms) —
// keep in sync with those durations if they change.
const OVERLAY_CLOSE_MS = 190;

function notifyStack() {
  stackListeners.forEach((update) => update());
}

function useFocusTrap(ref, active, onEscape, idRef) {
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;

  useEffect(() => {
    if (!active) return undefined;
    const previouslyFocused = document.activeElement;
    const focusable = () => Array.from(
      ref.current?.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') || [],
    ).filter((element) => element.getClientRects().length > 0);

    focusable()[0]?.focus();

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (overlayStack[overlayStack.length - 1] !== idRef.current) return;
        event.preventDefault();
        escapeRef.current?.();
      } else if (event.key === 'Tab') {
        const elements = focusable();
        if (!elements.length) return;
        const head = elements[0];
        const tail = elements[elements.length - 1];
        if (event.shiftKey && document.activeElement === head) {
          event.preventDefault();
          tail.focus();
        } else if (!event.shiftKey && document.activeElement === tail) {
          event.preventDefault();
          head.focus();
        }
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      const otherOverlays = overlayStack.filter((id) => id !== idRef.current);
      if (!otherOverlays.length && previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
  }, [active, ref, idRef]);
}

export function Overlay({ open, onClose, label, className = '', children }) {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  const [isTop, setIsTop] = useState(false);
  const panelRef = useRef(null);
  const idRef = useRef(++overlaySeq);

  useEffect(() => {
    if (open) {
      setMounted(true);
      const frame = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(frame);
    }
    setVisible(false);
    const timer = setTimeout(() => setMounted(false), OVERLAY_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!mounted) return undefined;
    const update = () => setIsTop(overlayStack[overlayStack.length - 1] === idRef.current);
    stackListeners.add(update);
    overlayStack.push(idRef.current);
    notifyStack();
    return () => {
      stackListeners.delete(update);
      const index = overlayStack.indexOf(idRef.current);
      if (index >= 0) overlayStack.splice(index, 1);
      notifyStack();
    };
  }, [mounted]);

  useEffect(() => {
    if (!mounted) return undefined;
    if (scrollLockCount++ === 0) {
      const { body } = document;
      const scrollbar = window.innerWidth - document.documentElement.clientWidth;
      savedOverflow = body.style.overflow;
      savedPaddingRight = body.style.paddingRight;
      body.style.overflow = 'hidden';
      if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`;
    }
    return () => {
      if (--scrollLockCount === 0) {
        document.body.style.overflow = savedOverflow;
        document.body.style.paddingRight = savedPaddingRight;
      }
    };
  }, [mounted]);

  useFocusTrap(panelRef, mounted && visible && isTop, onClose, idRef);

  if (!mounted) return null;

  return createPortal(
    <div className={`overlay ${visible ? 'is-open' : ''}`}>
      <div className="overlay-backdrop" onClick={onClose} aria-hidden="true" />
      <div className={`overlay-panel ${className}`} role="dialog" aria-modal="true" aria-label={label} ref={panelRef}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
