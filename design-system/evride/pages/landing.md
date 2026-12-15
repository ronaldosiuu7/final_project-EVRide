# Landing Page Overrides

> **PROJECT:** EVRide
> **Generated:** 2026-11-30 09:17:57
> **Updated:** 2026-12-11 — aligned with the shipped landing implementation
> **Page Type:** Landing / Marketing

> ⚠️ **IMPORTANT:** Rules in this file **override** the Master file (`design-system/MASTER.md`).
> Only deviations from the Master are documented here. For all other rules, refer to the Master.

---

## Page-Specific Rules

### Layout Overrides

- **Max Width:** 1200px page container (`width: min(1200px, calc(100% - 48px))`); the closing
  footer shell uses a 1180px inner container. Full-width sections, equal left/right edges.
- **Layout:** Single scrolling column with asymmetric editorial rows (closing CTA headline
  left / pill right; footer brand left / four link columns right). Not a centered narrow column.

### Spacing Overrides

- **Content Density:** Low — generous vertical whitespace (`clamp(64px, 8vw, 112px)` closing
  band, `clamp(48px, 6vw, 80px)` footer grid).

### Typography Overrides

- Display: Plus Jakarta Sans; body: Inter (runtime tokens in
  `frontend/src/styles/evride-tokens.css`). Headings `letter-spacing: -.03em`, `text-wrap: balance`.

### Color Overrides

- Light shell over the page background (`#F7FAF4`): dark forest text `#0D3524`, hairline
  divider `1px solid rgba(13, 53, 36, 0.12)`, lime `#C5F063` pill CTA with `#0D3524` label.
- Footer column titles: uppercase, `opacity: 0.72` (kept >= 4.5:1 contrast on the artwork).

### Component Overrides

- **Hero:** full-bleed `/images/hero-pixel-station.png` (fallback `hero-evride.jpg`) with a
  scrim; transparent Navbar over the hero. Station quick-search lives in the Navbar and
  feeds `StationsExplorer` (`#stations`) via the `evride:station-search` event — the former
  below-hero `QuickFinder` card was removed.
- **Closing footer (`.landing-closing-shell`):** one full-width shell spans the closing CTA
  band and the footer over a shared halftone terrain backdrop
  (`/images/footer-terrain-halftone.png`, `background-size: cover`,
  `background-position: left bottom`, `mix-blend-mode: multiply`, `aria-hidden` layer) so the
  dot pattern flows across the hairline with no seam at any zoom. Tier 1: two-line headline
  ("Trạm xe phủ khắp phố." / "Hành trình do bạn chọn.") + lime pill "Tìm trạm xe" → `/map`
  with dual-layer rolling-text hover. Tier 2: brand + Khám phá / Hướng dẫn / Tài khoản /
  Hỗ trợ columns (auth triggers via `openAuth`, support via `/app/support`). Tier 3: legal
  disclosures (Điều khoản sử dụng, Chính sách bảo mật, Quy chế hoạt động) + copyright.
  Responsive: 1280px horizontal, 768px 2x2 link grid, 375px stacked with `>= 44px` targets.

---

## Page-Specific Components

- `LandingClosingFooter` (unified closing CTA + footer, in
  `frontend/src/features/landing/ContentSections.jsx`)
- `StationsExplorer` (station finder + list, owns filter/URL state)
- Rolling-text CTA label (`RollingText` in `ui.jsx`, `.cta-roll` in `landing.css`)

---

## Recommendations

- Section order: Navbar → Hero → StationsExplorer (`#stations`) → Vehicles (`#vehicles`) →
  How (`#how`) → Pricing (`#pricing`) → Values → Promotions (`#offers`) → FAQ (`#faq`) →
  closing footer shell. Keep motion to `transform`/`opacity` only and respect
  `prefers-reduced-motion`.
