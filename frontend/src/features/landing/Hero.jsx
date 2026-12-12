import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../../lib/icons.jsx';
import { Photo } from '../../lib/primitives.jsx';
import { RollingText } from './ui.jsx';
import { magneticPointerFx } from '../../lib/pointerFx.js';
import { useTheme } from '../../lib/theme.jsx';

const HERO_IMAGE = '/images/hero-pixel-station.png';
const HERO_IMAGE_DARK = '/images/hero-pixel-station-dark.png';
const EYEBROW_TEXT = 'HỆ THỐNG TRẠM XE ĐIỆN TỰ ĐỘNG';
// Motion Primitives TextScramble defaults (MIT): 40ms/step, 0.8s total, 62-char set.
const SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const SCRAMBLE_SPEED_MS = 40;
const SCRAMBLE_TOTAL_FRAMES = 20;
const LOOP_INTERVAL_MS = 3200;
const LOOP_EXIT_MS = 320;
const ROTATE_PHRASES = ['theo trạm.', 'tính từng phút.', 'trả mọi điểm.'];
const HERO_TITLE_LABEL = 'Thuê xe máy điện theo trạm, tính từng phút, trả mọi điểm';

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// Array.from iterates code points, so Vietnamese diacritics are never split apart.
// Motion Primitives TextScramble: reveal once progress * length > i, else random char.
function scrambleFrame(frame) {
  const chars = Array.from(EYEBROW_TEXT);
  const progress = frame / SCRAMBLE_TOTAL_FRAMES;
  return chars.map((ch, i) => {
    if (ch === ' ') return ' ';
    if (progress * chars.length > i) return ch;
    return SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)];
  }).join('');
}

// Odometer ticker: each digit is a 0-9 column strip; CSS rolls it to --digit.
export function RollingNumber({ value }) {
  return (
    <span className="hero-ticker" aria-hidden="true">
      {Array.from(String(value), (ch, i) => (/^\d$/.test(ch) ? (
        <span className="hero-digit" key={i}>
          <span className="hero-digit-strip" style={{ '--digit': Number(ch) }}>
            {Array.from({ length: 10 }, (_, d) => <span key={d}>{d}</span>)}
          </span>
        </span>
      ) : (
        <span className="hero-digit-sep" key={i}>{ch}</span>
      )))}
    </span>
  );
}

export default function Hero({ priceRange }) {
  const { resolvedTheme } = useTheme();
  const [reducedMotion] = useState(prefersReducedMotion);
  // Static on first paint so the message reads instantly; the scramble is
  // a hover-only enhancement (onMouseEnter below), never a load gate.
  const [eyebrowText, setEyebrowText] = useState(EYEBROW_TEXT);
  const [loopIndex, setLoopIndex] = useState(0);
  const [exitingIndex, setExitingIndex] = useState(null);
  const [hasLooped, setHasLooped] = useState(false);
  const [rotatePaused, setRotatePaused] = useState(false);
  const scrambleTimerRef = useRef(null);
  const scrambleFrameRef = useRef(0);
  const loopIndexRef = useRef(0);

  // Layer 1 — TextScramble (Motion Primitives): 20 steps x 40ms on mount,
  // replayable on hover like their trigger example; locks to the final text.
  const startScramble = useCallback(() => {
    if (reducedMotion || scrambleTimerRef.current !== null) return;
    scrambleFrameRef.current = 0;
    scrambleTimerRef.current = window.setInterval(() => {
      scrambleFrameRef.current += 1;
      if (scrambleFrameRef.current >= SCRAMBLE_TOTAL_FRAMES) {
        window.clearInterval(scrambleTimerRef.current);
        scrambleTimerRef.current = null;
        setEyebrowText(EYEBROW_TEXT);
      } else {
        setEyebrowText(scrambleFrame(scrambleFrameRef.current));
      }
    }, SCRAMBLE_SPEED_MS);
  }, [reducedMotion]);

  useEffect(() => () => {
    if (scrambleTimerRef.current !== null) {
      window.clearInterval(scrambleTimerRef.current);
      scrambleTimerRef.current = null;
    }
  }, []);

  // Layer 2 — TextLoop (Motion Primitives): modulo index on an interval,
  // outgoing phrase exits while the next enters (see heroLoop keyframes).
  useEffect(() => {
    loopIndexRef.current = loopIndex;
  }, [loopIndex]);

  useEffect(() => {
    if (reducedMotion || rotatePaused) return undefined;
    const timer = window.setInterval(() => {
      const prev = loopIndexRef.current;
      setExitingIndex(prev);
      setHasLooped(true);
      setLoopIndex((prev + 1) % ROTATE_PHRASES.length);
    }, LOOP_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [reducedMotion, rotatePaused]);

  useEffect(() => {
    if (exitingIndex === null) return undefined;
    const timer = window.setTimeout(() => setExitingIndex(null), LOOP_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [exitingIndex]);

  const pauseRotation = () => setRotatePaused(true);
  const resumeRotation = () => setRotatePaused(false);

  const formatPriceDigits = (value) => {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num.toLocaleString('vi-VN') : null;
  };
  const first30Min = formatPriceDigits(priceRange?.min);
  const first30Max = formatPriceDigits(priceRange?.max);
  const first30Label = first30Min && first30Max && first30Min !== first30Max
    ? `${first30Min}–${first30Max}`
    : (first30Min ?? '10.000');
  const metricsLabel = `30 phút giữ xe miễn phí · ${first30Label}đ / 30 phút đầu`;

  return (
    <section className="hero" id="top" aria-labelledby="hero-title">
      <div className="hero-bg" aria-hidden="true">
        <Photo className="hero-bg-photo flat" src={resolvedTheme === 'dark' ? HERO_IMAGE_DARK : HERO_IMAGE} fallbackSrc={resolvedTheme === 'dark' ? HERO_IMAGE : '/images/hero-evride.jpg'} alt="" priority />
      </div>
      <div className="hero-scrim" aria-hidden="true" />
      <div className="container hero-inner">
        <div className="hero-copy">
          <p className="hero-eyebrow" aria-label={EYEBROW_TEXT} onMouseEnter={startScramble}>
            <span aria-hidden="true">{eyebrowText}</span>
          </p>
          <h1
            className="hero-title"
            id="hero-title"
            aria-label={HERO_TITLE_LABEL}
            onMouseEnter={pauseRotation}
            onMouseLeave={resumeRotation}
            onFocusCapture={pauseRotation}
            onBlurCapture={resumeRotation}
          >
            <span className="hero-title-mask" aria-hidden="true">
              <span className="hero-title-rise hero-title-rise--line1">Thuê xe máy điện</span>
            </span>
            <em className="hero-title-mask hero-rotator-mask" aria-hidden="true">
              <span className="hero-title-rise hero-title-rise--line2">
                <span className="hero-loop-stage">
                  {exitingIndex !== null && (
                    <span key={`exit-${exitingIndex}-${loopIndex}`} className="hero-loop-item hero-loop-exit">
                      {ROTATE_PHRASES[exitingIndex]}
                    </span>
                  )}
                  <span key={loopIndex} className={`hero-loop-item${hasLooped ? ' hero-loop-enter' : ''}`}>
                    {ROTATE_PHRASES[loopIndex]}
                  </span>
                </span>
              </span>
            </em>
          </h1>
          <p className="hero-subtitle">Mở khóa tại trạm gần bạn, trả xe linh hoạt ở bất kỳ điểm trống nào. Toàn bộ giá cước và tiền cọc hiển thị minh bạch trên từng xe trước khi đặt.</p>
          <div className="hero-actions">
            <span className="hero-magnetic" {...magneticPointerFx}>
              <a className="btn btn-primary" href="#stations" aria-label="Tìm trạm xe">
                <RollingText text="Tìm trạm xe" />
                <Icon name="arrowRight" size={17} className="cta-arrow" />
              </a>
            </span>
            <a className="btn btn-outline" href="#vehicles" aria-label="Xem xe sẵn sàng">
              <RollingText text="Xem xe sẵn sàng" />
            </a>
          </div>
          <p className="hero-note hero-metrics" aria-label={metricsLabel}>
            <span className="hero-metric" aria-hidden="true"><strong><RollingNumber value="30" /></strong> phút giữ xe miễn phí</span>
            <span className="hero-metric-sep" aria-hidden="true">·</span>
            <span className="hero-metric" aria-hidden="true"><strong><RollingNumber value={first30Label} />đ</strong> / 30 phút đầu</span>
          </p>
        </div>
      </div>
      <span className="hero-sentinel" data-hero-sentinel aria-hidden="true" />
    </section>
  );
}
