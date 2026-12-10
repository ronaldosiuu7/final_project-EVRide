// Pointer-driven polish for showcase cards (Option A: CSS only, no library).
// Handlers write custom properties on the hovered element itself and never
// transform ancestors — safe to use on landing cards/hero, never on map wrappers.

function finePointerMotionAllowed() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches
    && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Spread onto a card: sets --mx/--my for the spotlight layer and
// --tilt-x/--tilt-y consumed by the card media image transform.
// Max tilt defaults to 5deg; override with data-tilt-max="3".
export const cardPointerFx = {
  onPointerMove(event) {
    if (event.pointerType && event.pointerType !== 'mouse') return;
    if (!finePointerMotionAllowed()) return;
    const el = event.currentTarget;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    el.style.setProperty('--mx', `${x}px`);
    el.style.setProperty('--my', `${y}px`);
    const max = Number(el.dataset.tiltMax) || 5;
    const px = (x / rect.width - 0.5) * 2;
    const py = (y / rect.height - 0.5) * 2;
    el.style.setProperty('--tilt-y', `${(px * max).toFixed(2)}deg`);
    el.style.setProperty('--tilt-x', `${(-py * max).toFixed(2)}deg`);
  },
  onPointerLeave(event) {
    const el = event.currentTarget;
    el.style.setProperty('--tilt-x', '0deg');
    el.style.setProperty('--tilt-y', '0deg');
  },
};

// Spread onto a decorative wrapper around a CTA: drifts the wrapper by a
// few px toward the cursor. The pressable inside keeps its own :active state.
export const magneticPointerFx = {
  onPointerMove(event) {
    if (event.pointerType && event.pointerType !== 'mouse') return;
    if (!finePointerMotionAllowed()) return;
    const el = event.currentTarget;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dx = clamp((event.clientX - (rect.left + rect.width / 2)) * 0.12, -4, 4);
    const dy = clamp((event.clientY - (rect.top + rect.height / 2)) * 0.12, -3, 3);
    el.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
  },
  onPointerLeave(event) {
    event.currentTarget.style.transform = '';
  },
};
