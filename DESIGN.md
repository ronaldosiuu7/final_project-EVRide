---
name: EVRide
description: Hệ thống thiết kế cho thuê xe máy điện theo trạm tại Việt Nam — trạm sạc giữa phố
colors:
  station-deep-green: "#175C2E"
  station-deep-green-dark: "#0D3524"
  meadow-mid-green: "#639B06"
  electric-lime: "#C5F063"
  hero-sky: "#2E7FC2"
  amber-accent: "#D97706"
  ink-navy: "#0B2436"
  grass-bg: "#F7FAF4"
  surface-white: "#FFFFFF"
  surface-meadow: "#F1F6EE"
  line-hairline: "#DCE8DE"
typography:
  display:
    fontFamily: "Plus Jakarta Sans, system-ui, sans-serif"
    fontSize: "clamp(2.6rem, 5.2vw, 4.5rem)"
    fontWeight: 800
    lineHeight: 1.05
  headline:
    fontFamily: "Plus Jakarta Sans, system-ui, sans-serif"
    fontSize: "clamp(2rem, 3.4vw, 3rem)"
    fontWeight: 800
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 700
rounded:
  sm: "10px"
  base: "16px"
  lg: "24px"
  xl: "32px"
spacing:
  button-padding: "9px 16px"
  input-padding: "10px 12px"
  section-gap: "96px"
components:
  button-primary:
    backgroundColor: "{colors.station-deep-green}"
    textColor: "{colors.surface-white}"
    rounded: "{rounded.sm}"
    padding: "9px 16px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.station-deep-green-dark}"
    textColor: "{colors.surface-white}"
  button-brand-lime:
    backgroundColor: "{colors.electric-lime}"
    textColor: "{colors.station-deep-green-dark}"
    rounded: "999px"
    padding: "12px 26px"
    height: "52px"
  button-outline:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.ink-navy}"
    rounded: "{rounded.sm}"
    padding: "9px 16px"
    height: "44px"
  input:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.ink-navy}"
    rounded: "{rounded.sm}"
    padding: "10px 12px"
    height: "46px"
  badge-pill:
    rounded: "999px"
    padding: "5px 11px"
---

# Design System: EVRide

Nguồn sự thật runtime là `frontend/src/styles/evride-tokens.css`, scoped vào từng surface (`.landing, .overlay, .customer-app, .ev-map, .ev-explorer, .admin-container, .toast`) — không bao giờ đặt biến tùy chỉnh trên `:root` trong feature CSS. Product truth nằm ở `PRODUCT.md`; file cũ `design-system/evride/MASTER.md` chỉ còn giá trị lưu trữ (phần spec generated đã gắn nhãn ARCHIVE).

## Overview

**Creative North Star: "Trạm sạc giữa phố" (The City Charging Stop)**

EVRide là một trạm điện trong thành phố: khách đến, thấy xe sẵn sàng kèm pin và giá rõ ràng, thuê theo phút và trả ở trạm kế tiếp. Hệ thống hình ảnh bám vào ẩn dụ đó — artwork hero riêng của trạm, ảnh trạm/xe thật, và nhịp chuyển động của một dịch vụ vận hành tại trạm (xe chạy qua trong marquee, pin nhấp nháy, cước đếm theo phút) thay vì trang trí trừu tượng.

Giọng điệu giao diện tiếng Việt, plain-spoken và minh bạch tiền: giá, cọc và cách tính hiện ra trước khi xác nhận thay vì ẩn sau lớp bán hàng. Motion nhanh và có chủ đích (chủ yếu 160–340ms, ease-out), mọi bề mặt đều dừng đúng cách khi người dùng bật reduced-motion.

**Key Characteristics:**
- Xanh trạm sâu làm màu chủ đạo, lime điện là điểm nhấn thương hiệu hằng số giữa hai theme.
- Ảnh/artwork thật của trạm và xe dẫn đầu; không stock generic, không icon emoji.
- Thẻ và nút "lifted tại trạm": shadow mềm nhiều lớp cộng border line, hover nhấc 2px, press thu 0.98.
- Token scoped theo surface; `/admin` là ngoại lệ có chủ đích (palette/font riêng trong `admin.css`, chỉ nhận biến từ tokens chung).

## Colors

Bảng màu đồng bộ với hero artwork: mực xanh navy sâu, xanh rừng từ xe/cỏ, lime điện và sắc cỏ nhạt.

### Primary
- **Xanh trạm sâu (Station Deep Green)** (#175C2E): màu primary light theme — nút chính, trạng thái active, liên kết nhấn. Ở dark theme, `--primary` lật thành electric lime (`#C5F063`) với chữ `#0B1408`.
- **Xanh trạm đậm** (#0D3524): hover của primary, chữ trên nền lime, `accent-on-accent` ở light theme.
- **Xanh cỏ trung** (#639B06): `primary-mid` — viền focus của input, gạch nhấn phụ.
- **Lime điện (Electric Lime)** (#C5F063): token `--brand-lime`, hằng số giữa hai theme, chỉ dùng nơi chính lime là chủ ý thiết kế: brand mark, pill CTA ở hero/closing footer, nút submit của nav-search, icon toast. Không thay bằng `--primary`.

### Secondary
- **Amber accent** (#D97706, dark: #FFB224): nhấn phụ có chủ đích (số bước walkthrough, badge accent, cảnh báo nhẹ), không dùng làm màu nút chính.

### Neutral
- **Ink navy** (#0B2436): chữ chính light theme (dark: #F3F6F8).
- **Grass bg** (#F7FAF4): nền canvas light (dark: #0B0F12); **surface-meadow** (#F1F6EE) và **surface-3** (#E7F0E2) là hai lớp nền kế tiếp.
- **Muted/faint** (#4E6B74 / #46626E): chữ phụ; **line-hairline** (#DCE8DE): border hairline.

### Named Rules
**The Brand-Lime Rule.** Lime `#C5F063` xuất hiện qua token `--brand-lime` ở đúng các điểm thương hiệu kể trên; mọi điểm khác dùng `--primary` theo theme. Hardcode hex lime trong feature CSS là sai quy ước.
**The Surface-Scoped Rule.** Biến token chỉ sống trên container của surface; thêm token mới phải thêm vào danh sách selector scoped ở `evride-tokens.css`, không thêm vào `:root`.

## Typography

**Display / Body Fonts:** Plus Jakarta Sans (`--font-display`) cho tiêu đề, số giá và tên thương hiệu; Inter (`--font-body`) cho body và control. Cặp font được load tại `frontend/index.html` với `lang="vi"` và preconnect.

### Hierarchy
- **Display** (Plus Jakarta Sans 800, `clamp(2.6rem, 5.2vw, 4.5rem)`, line-height 1.05): hero title một trang, một `h1` duy nhất.
- **Headline** (Plus Jakarta Sans 800, `clamp(2rem, 3.4vw, 3rem)`): tiêu đề section.
- **Title** (Plus Jakarta Sans 800, ~1.125rem): tiêu đề card, bước walkthrough.
- **Body** (Inter 400, 1rem/1.5): văn bản thường; section dùng `text-wrap: pretty` trên các surface chính.
- **Label** (Inter 700, 0.8125rem): nhãn form, nút (0.875rem/700), eyebrow (0.72rem uppercase, letter-spacing .13em).
- Số liệu dùng `tabular-nums` (`price-value`, `battery-num`, hero metrics).

## Layout

- Container `.container` dùng chung; section landing xếp dọc một cột chính với heading `SectionHeading` (eyebrow + h2 + mô tả + action) mở đầu mỗi section.
- Hero full-bleed một màn hình với sentinel dưới đáy để nav chuyển từ trong suốt sang đặc khi cuộn qua hero.
- Stations/Vehicles dùng marquee vô hạn (thời lượng 38–90s theo số card, dừng khi hover/focus-within/active); walkthrough dùng cột bước sticky + panel xem trước.
- Breakpoints quan sát trong CSS landing: 1080px (ẩn nav-search trên bar, chuyển vào drawer), 820px và 480px (thu hero/section), cùng các mốc tương ứng ở customer/map/admin.
- Khoảng cách theo thang hệ thống hiện có trong từng stylesheet của surface; token spacing dùng cho nút/input ghi ở frontmatter.

## Elevation & Depth

**Shadow Vocabulary:**
- `--shadow-1: 0 1px 2px rgba(15, 23, 42, .05)` — nâng nhẹ mặc định cho card/input.
- `--shadow-2: 0 12px 32px -12px rgba(15, 23, 42, .18)` — card hover, popover, pill nổi (nav-search hint).
- `--shadow-3: 0 28px 64px -24px rgba(15, 23, 42, .30)` — modal/dialog.

**The Lifted-at-Station Rule.** Elevation là shadow mềm có offset cộng border `line`/`line-btn`; hover trên control có pointer tinh (gate `@media (hover: hover) and (pointer: fine)`) nhấc 2px, press thu `scale(.98)`. Không halo màu lệch 0-offset, không shadow cứng kiểu hard-offset.

## Shapes

- Thang bo góc theo token: sm 10px (nút/input), base 16px (card), lg 24px, xl 32px (panel lớn); pill 999px cho badge, nút hero/nav-search và toggle nhỏ.
- Border 1px theo vai trò: `line` (hairline), `line-soft`, `line-input`/`line-btn` (#7B9388) cho control cần tương phản cao.
- Leaflet: không đặt `transform`/`filter`/`perspective` lên ancestor bọc `.leaflet-container` hay pane; fade của map pane chỉ dùng opacity để không lệch tọa độ pin.

## Components

### Buttons
Chữ Inter 700, min-height 44px (hero pill 52px), transition từng thuộc tính 160–180ms với `--ease-out: cubic-bezier(.22, 1, .36, 1)`; `:active` thu `scale(.98)`, disabled mờ 0.55 + `not-allowed`.
- **Primary:** nền `--primary`, chữ `--on-primary`; hover nền `--primary-hover`.
- **Brand-lime pill:** nền `var(--brand-lime)`, chữ `#0D3524`, bo 999px — chỉ dùng cho CTA hero/closing và các điểm thương hiệu theo Brand-Lime Rule.
- **Outline:** nền `--surface`, chữ `--ink`, viền `--line-btn`. **Ghost:** trong suốt, dùng cho “Đăng nhập” trên topbar.
- **Icon button:** tối thiểu 44×44px, luôn có `aria-label`.

### Inputs
Nền `--surface`, viền `--line-input`, bo sm, min-height 46px; focus viền `--primary-mid` + ring `0 0 0 3px var(--focus-ring)`; lỗi đặt `aria-invalid=true` + chữ lỗi ngay dưới field (`.form-error`, 0.75rem, `--danger`). Nav-search là pill kính 44px (drawer 52px) với icon, input `maxLength=50` và hint rỗng dạng `role=status` gắn `aria-describedby`.

### Cards
Nền `--surface`, bo base, border hairline/line + `--shadow-1`; hover theo gate pointer-fine. Card trạm/xe gồm media ảnh thật, badge số xe/chỗ trống/pin, giá và nút “Xem chi tiết”; bản clone trong marquee mang `aria-hidden` và loại khỏi tab order.

### Badges & Chips
Pill 999px, chữ 0.75rem/700, theo tone success/warning/danger/neutral/accent với cặp nền–chữ theo theme.

### Navigation & Dialogs
Header trong suốt trên hero, đặc (`is-past-hero`) khi sentinel qua dưới bar; drawer mobile đóng bằng Escape; auth modal dùng focus-trap có Escape ở overlay dùng chung, scale từ điểm neo của nút mở (modal căn giữa thì scale từ center). Focus-visible toàn cục: outline 2px `--primary`, offset 3px.

### Hero (signature)
Artwork trạm riêng theo theme, eyebrow tĩnh ngay khi tải (scramble chỉ chạy khi hover), vòng lặp cụm từ 3200ms dừng khi hover/focus, odometer số liệu giá, và một khoảnh khắc entrance duy nhất. Mọi animation của hero tắt khi reduced-motion.

## Do's and Don'ts

### Do:
- **Do** dùng token scoped theo surface và thêm token mới vào selector list ở `evride-tokens.css` thay vì `:root`.
- **Do** dùng `var(--brand-lime)` cho mọi điểm lime thương hiệu; dùng `--primary` cho màu chủ đạo theo theme.
- **Do** giữ nút tối thiểu 44px, `:active { transform: scale(.98) }`, transition chỉ transform/opacity và các thuộc tính màu cụ thể — không `transition: all`.
- **Do** tôn trọng `prefers-reduced-motion` trong cả CSS lẫn JS, và giữ focus-visible nhìn thấy được trên mọi surface.
- **Do** dùng ảnh trạm/xe thật trong `public/images/` và icon SVG từ `src/lib/icons.jsx` — không emoji làm icon, không caption giải thích ảnh.
- **Do** animate transform/opacity bằng `--ease-out`; entrance 160–340ms, không bao giờ `scale(0)`.

### Don't:
- **Don't** implement theo các bảng màu/font trong `design-system/evride/MASTER.md` từ `## Global Rules` trở xuống — đó là spec generated đã lưu trữ; nguồn chuẩn là file này và `evride-tokens.css`.
- **Don't** đặt `transform`/`filter` lên ancestor của Leaflet map; chỉ fade opacity cho pane.
- **Don't** thêm gradient tím, glass/blur trang trí không có mục đích, hay hiệu ứng shader cho landing — hero artwork thật là visual chính.
- **Don't** restyle `/admin` để “đồng bộ” ngoài một nhiệm vụ được duyệt riêng; ngoại lệ admin được ghi nhận tại đây.
- **Don't** bịa số liệu, đánh giá hay lời chứng chưa có trong `PRODUCT.md` (mục Evidence on Hand).
