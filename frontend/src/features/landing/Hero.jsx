import React, { useEffect, useState } from 'react';
import { Icon } from '../../lib/icons.jsx';
import { Photo } from '../../lib/primitives.jsx';
import { useTheme } from '../../lib/theme.jsx';
import { usePrefersReducedMotion, useScramble } from '../../lib/hooks.js';

const HERO_IMAGE = '/images/hero-pixel-station.webp';
const HERO_IMAGE_DARK = '/images/hero-pixel-station-dark.webp';
const EYEBROW_TEXT = 'HỆ THỐNG TRẠM XE ĐIỆN TỰ ĐỘNG';
const LOOP_INTERVAL_MS = 3200;
const ROTATE_PHRASES = ['theo trạm.', 'tính từng phút.', 'trả mọi điểm.'];
const HERO_TITLE_LABEL = 'Thuê xe máy điện theo trạm, tính từng phút, trả mọi điểm';

export default function Hero() {
  const { resolvedTheme } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  // Scramble is a hover-only enhancement on the eyebrow (real text always
  // in aria-label); the loop rotates phrases on one interval, each phrase
  // entering via the heroLoopEnter keyframes keyed by index.
  const { text: eyebrowText, start: startScramble } = useScramble(EYEBROW_TEXT);
  const [loopIndex, setLoopIndex] = useState(0);
  const [rotatePaused, setRotatePaused] = useState(false);

  useEffect(() => {
    if (reducedMotion || rotatePaused) return undefined;
    const timer = window.setInterval(() => {
      setLoopIndex((prev) => (prev + 1) % ROTATE_PHRASES.length);
    }, LOOP_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [reducedMotion, rotatePaused]);

  const pauseRotation = () => setRotatePaused(true);
  const resumeRotation = () => setRotatePaused(false);

  return (
    <section className="hero" id="top" aria-labelledby="hero-title">
      <div className="hero-bg" aria-hidden="true">
        <Photo className="hero-bg-photo flat" src={resolvedTheme === 'dark' ? HERO_IMAGE_DARK : HERO_IMAGE} fallbackSrc={resolvedTheme === 'dark' ? HERO_IMAGE : '/images/hero-evride.jpg'} alt="" priority />
        <svg className="hero-cloud" viewBox="0 0 160 40" focusable="false" shapeRendering="crispEdges">
          <path fill="currentColor" d="M0 34h12v-6h14v-8h18v-6h12V6h10V2h24v4h10v8h8v8h14v-4h12v6h7v6h11v4h8v4H0Z" />
          <path fill="#698fae" opacity=".48" d="M0 34h32v-5h16v4h24v-6h12v-6h10v-7h6v8h8v6h20v4h13v2h19v4H0Z" />
        </svg>
        <svg className="hero-cloud hero-cloud-far" viewBox="0 0 120 26" focusable="false" shapeRendering="crispEdges">
          <path fill="currentColor" d="M0 22h14v-5h10v-5h16v4h9V9h8V4h12V1h15v5h7v8h11v4h10v4h8v3H0Z" />
        </svg>
        <svg className="hero-flock" viewBox="0 0 112 48" focusable="false" fill="currentColor">
          {['translate(4 21) scale(.72)', 'translate(46 9)', 'translate(80 31) scale(.84)'].map(position => (
            <g key={position} transform={position}>
              <path d="M0 0h6v2h5v3h3V3h4V1h7v2h-5v2h-4v3h-5V6H8V4H4V2H0Z" />
            </g>
          ))}
        </svg>
      </div>
      <div className="hero-scrim" aria-hidden="true" />
      <div className="container hero-inner">
        <div className="hero-copy">
          <p className="hero-eyebrow" aria-label={EYEBROW_TEXT} onMouseEnter={() => { if (!reducedMotion) startScramble(); }}>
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
                  <span key={loopIndex} className="hero-loop-item hero-loop-enter">
                    {ROTATE_PHRASES[loopIndex]}
                  </span>
                </span>
              </span>
            </em>
          </h1>
          <p className="hero-subtitle">Mở khóa tại trạm gần bạn, trả xe linh hoạt ở bất kỳ điểm trống nào. Toàn bộ giá cước và tiền cọc hiển thị minh bạch trên từng xe trước khi đặt.</p>
          <div className="hero-actions">
            <a className="btn btn-primary" href="#stations" aria-label="Tìm trạm xe">
              Tìm trạm xe
              <Icon name="arrowRight" size={17} className="cta-arrow" />
            </a>
            <a className="btn btn-outline" href="#vehicles" aria-label="Xem xe sẵn sàng">
              Xem xe sẵn sàng
            </a>
          </div>
        </div>
      </div>
      <span className="hero-sentinel" data-hero-sentinel aria-hidden="true" />
    </section>
  );
}
