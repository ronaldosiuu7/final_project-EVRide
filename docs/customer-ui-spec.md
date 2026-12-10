# EVRide Customer Portal UI Spec (`/app/*`)

> **Status:** Approved 2026-12-09 — decisions Q1–Q7 = A (all recommended options).
> **Scope:** Frontend redesign of the authenticated customer portal only.
> **Gate:** This spec must be reviewed before any `.jsx` / `.css` is edited.
> No backend, schema, migration, or API-contract changes in this phase.
> Git boundary (AGENTS.md): never `git commit` / `git push` automatically;
> leave changes unstaged for human review.

## 1. Locked decisions

| # | Decision | Choice |
|---|----------|--------|
| Q1 | Visual direction & density | **Modern Mobility SaaS, medium density.** Warm off-white `#FAF9F6` background, dark teal sidebar `#0B1F1D`, Eco Teal `--primary #0F766E` as primary, Warm Amber `--accent #C2410C` only for primary CTA / urgency. Radius 16 default (24 cards max), padding/gap 16–24. Tabular numerals for money/time. Reject the legacy Aurora UI / sky-blue / Noto Sans Thai direction in `design-system/evride/MASTER.md` (self-declared outdated at `MASTER.md:15`). |
| Q2 | Overview priority (no active rental) | **Booking-first.** The find-vehicle hero is the largest block; wallet/KYC are compact KPIs. |
| Q3 | Topbar wallet + KYC | **Wallet pill always visible.** KYC badge only when the user has no `VERIFIED` document; label is `Chờ duyệt` if a `PENDING` doc exists, else `Chưa xác minh`. Both link to their pages. Layout fetches once on mount with skeleton/non-blocking error states. |
| Q4 | Active-trip / GPS placement | **Overview shows summary only** (status badge, hold countdown or elapsed time, vehicle, pickup station, CTA into Rentals). GPS demo, return flow, and server quote stay exclusively in `RentalsPage`. No duplicated stateful flow, no implication of real-time customer GPS tracking. |
| Q5 | Navigation by viewport | **<768px:** bottom nav (Tổng quan, Bản đồ, Thuê xe, Ví, Thêm→drawer) + drawer for Lịch sử/Hồ sơ/Hỗ trợ/Đăng xuất. **768–1279px:** 72px icon rail with tooltips/labels and active-trip dot. **≥1280px:** 256px grouped sidebar. |
| Q6 | Phase-1 scope | **Shell + Overview + shared patterns** (PageHead, FilterBar, responsive list, pagination, detail drawer), visually applied to Wallet/History. Rentals/Profile/Support get shell/pattern alignment only — no logic changes to reserve/cancel/return-quote, document upload, ticket creation, or idempotency. |
| Q7 | Promo / recent / nearest on dashboard | **Real data only.** Promotions from `GET /promotions` and recent trips from `GET /rentals`; hide the block when empty or errored. No fake "nearest station" without coords/geolocation permission. |

## 2. Non-goals & invariants (must not regress)

- Routes unchanged: `/app`, `/app/map`, `/app/rentals`, `/app/wallet`,
  `/app/history`, `/app/profile`, `/app/support`.
- No new/changed endpoints, payloads, status codes. Preserve `409` conflict
  mapping (`VEHICLE_UNAVAILABLE`, `ACTIVE_RENTAL_EXISTS`,
  `VERIFIED_CCCD_REQUIRED`, `INSUFFICIENT_BALANCE`, …) and `422` field errors
  via `extractFieldErrors`.
- Preserve `Idempotency-Key` flows (reserve, cancel, wallet top-up, ticket
  evidence attach) in `frontend/src/lib/idempotency.js`.
- Preserve the 2-step KYC upload: front/back file ids are kept on retry
  (`ProfilePage` `uploaded.front/back`), validation JPEG/PNG/WebP ≤10 MB.
- Preserve server-authoritative quotes: return quote numbers come from the
  backend; UI copy keeps "STAFF/MANAGER tiếp nhận" disclaimer. Customer
  incident/report stays a support ticket (no direct incident endpoint).
- Scoped CSS only: every rule under `.customer-app` (tokens live in
  `frontend/src/styles/evride-tokens.css`, aliased `--c-*` there). Never
  `:root`/`body` in feature CSS.
- Leaflet safety: no `transform`/`filter`/`perspective` on ancestors of
  `.leaflet-container`; map-route stage animates opacity only; call
  `map.invalidateSize()` when the map container toggles/resizes. `/app/map`
  and the maps inside Rentals (GPS demo, return flow) must keep working.
- Motion/a11y: animate `transform`/`opacity` only; honor
  `prefers-reduced-motion`; keep visible `:focus-visible`; tabs keep
  `role=tablist/tab/tabpanel`; timers keep `role="timer"`.

## 3. App shell

### 3.1 Sidebar (≥1280px) / icon rail (768–1279px)

- Brand row (bolt mark + EVRide), then grouped nav:
  - *Chính:* Tổng quan `/app`, Bản đồ trạm `/app/map`, Thuê xe & chuyến đi `/app/rentals`
  - *Tài chính:* Ví & giao dịch `/app/wallet`, Lịch sử & hóa đơn `/app/history`
  - *Tài khoản:* Hồ sơ & giấy tờ `/app/profile`, Hỗ trợ & FAQ `/app/support`
- Active item: teal fill + left indicator bar (existing style).
- Badge: small dot/count on "Thuê xe" when an active rental exists
  (`RESERVED`/`IN_RENT`/`RETURN_PENDING`).
- Footer: user card (avatar initial, name, role), "Về Landing Page", Đăng xuất.
- Icon rail: same destinations, icon + tooltip, footer collapses to icon buttons.

### 3.2 Mobile (<768px)

- Bottom nav, 5 slots max: Tổng quan, Bản đồ, **Thuê xe** (emphasized),
  Ví, Thêm. "Thêm" opens the existing drawer containing Lịch sử, Hồ sơ,
  Hỗ trợ, Về Landing Page, Đăng xuất, plus user name/role header.
- Bottom nav respects `env(safe-area-inset-bottom)`; content gets bottom
  padding so nothing hides behind it. No horizontal scroll at 375px.

### 3.3 Topbar (all viewports)

Left: menu toggle (mobile/tablet drawer) + current page title.
Right, in order: active-rental chip (only when active; countdown when
`RESERVED`), KYC badge (only when not verified, per Q3), wallet pill
(`formatMoney(balance)`, skeleton while loading), user chip/avatar.

Data: `api.getWallet()`, `api.getDocuments({page:1,page_size:100})`,
`api.getRentals({page:1,page_size:20})` filtered client-side to active
statuses (same derivation already used in Overview/Rentals). Failures are
non-blocking: wallet pill hides its value, chip/badge simply don't render;
full error+retry lives on the destination page.

### 3.4 Content frame

- Desktop max-width ~1200px (raised from 1040px), fluid below.
- PageHead pattern every page: `h1` (28–32px), one-line description,
  optional primary action on the right (`Tìm trạm`, `Nạp tiền demo`, …).
- Detail surfaces: right-side drawer on desktop, full-screen sheet on
  mobile, built on the existing `Overlay`. Modal dialogs only for
  destructive confirmation (cancel hold) and image preview.

## 4. Dashboard Overview (`/app`)

Order top→bottom:

1. **Live hero (conditional, per Q2/Q4):**
   - `RESERVED`: badge `Đang giữ xe`, countdown (reuse `HoldTimer` logic),
     vehicle name, pickup station name/address (`api.station(id)`),
     CTAs *Chỉ đường tới trạm nhận* (Google Maps dir link as today) and
     *Xem chuyến đi*; secondary *Hủy giữ xe* → confirm overlay → RentalsPage cancel flow.
   - `IN_RENT` / `RETURN_PENDING`: elapsed minutes, status badge, CTA
     *Xem chuyến đi / Trả xe* → `/app/rentals`.
   - None: booking hero — headline, CTA chính *Tìm trạm & xe* → `/app/map`,
     CTA phụ *Thuê xe ngay* → `/app/rentals`. No fabricated nearest station.
2. **KPI strip (4):** Số dư ví (`getWallet`) · Trạng thái KYC (derived from
   documents, link to `/app/profile`) · Chuyến đã thuê (`meta.total` from
   `getRentals`, only if present) · Ưu đãi khả dụng (count from
   `promotions`, block hidden when empty/error).
3. **Main + rail:** left = *Chuyến gần đây* (latest 3–5 from `getRentals`,
   row click → `/app/history?rentalId=<id>` opening the existing detail
   overlay); right = *Thao tác nhanh* (Bản đồ trạm, Ví & nạp demo,
   Hoàn thiện KYC khi chưa verify, Hỗ trợ) + promo snapshot when data exists.
4. Each block loads/errors/empties independently (`EmptyState`/`ErrorState`
   from `frontend/src/features/landing/ui.jsx`, skeleton from tokens).

## 5. Sub-page alignment

Shared pattern: PageHead → FilterBar (only backend-supported filters) →
list (table-like rows ≥768px, stacked cards <768px) → pagination
(`Trang x/y · N …`, Trước/Sau) → detail drawer. Status text always via the
existing label maps + tone badges (`tone-success/warning/danger/neutral/info`).

- **RentalsPage:** desktop two-column: main = steps (Giữ xe → Đang đi →
  Trả xe → Hóa đơn) + contextual card (hold / GPS demo / invoice);
  sticky rail = summary, countdown, actions, quote result. ReturnFlow
  keeps map⇄list sync. Dev-only `?variant=A|B|C` prototypes untouched.
  Polling (`reload` every 15s) and conflict handling unchanged.
- **WalletPage:** featured teal balance card first; top-up demo card second
  (quick amounts + custom, idempotent); transactions list with
  `type`/`status` filters, `page_size: 10`, amount column. Deposit copy
  ("tiền cọc không nằm trong số dư ví") retained.
- **HistoryPage:** move off inherited `wal-*` classes to the shared list
  pattern; status filter (`''/COMPLETED/CANCELLED/EXPIRED`); rows show
  vehicle, date, status badge, total; detail drawer keeps invoice +
  ReviewBlock (no re-submit). Station display: use `pickup_station` name
  only if the rental payload provides it; otherwise keep the id — do not
  invent a field.
- **ProfilePage:** add KYC stepper above tabs: Thông tin → Giấy tờ
  (mặt trước/sau) → Chờ duyệt/Đã xác minh, driven by `verified_status`.
  Tabs (profile/documents/password) unchanged in behavior; document
  preview moves to `Overlay`. KYC badge deep-link: `/app/profile` with
  documents tab selected (URL param if implemented, local state otherwise —
  decide during implementation, default to URL param for shareability).
- **SupportPage:** tabs Chatbot FAQ / Ticket / Sự cố unchanged; incident tab
  titled "Báo cáo sự cố qua ticket" with the existing backend-honesty copy;
  ticket create form in a drawer on desktop, inline on mobile; chat keeps
  quick questions, sources overlay, and 429/500/503 retry copy.

## 6. Data contract touchpoints (read-only in this phase)

| UI need | Existing call (`frontend/src/lib/api.js`) | Notes |
|---|---|---|
| Active rental / recent trips | `getRentals`, `getRental`, `getInvoice` | Active = `RESERVED`/`IN_RENT`/`RETURN_PENDING` |
| Wallet balance & tx | `getWallet`, `getWalletTransactions`, `topUpWallet` | Top-up idempotent; demo flag copy retained |
| KYC status & docs | `getDocuments`, `createDocument`, `uploadFile`, `downloadFile`, `getDocumentSensitive` | Masked doc number only in lists |
| Reserve/cancel/quote/review | `createRental`, `cancelRental`, `requestReturnQuote`, `createReview`/`getReview` | All idempotent where keyed today |
| Stations & vehicles | `stations`, `station`, `stationVehicles`, `vehicle`, `vehicles` | Return picker uses `has_return_space: true` |
| Support | `getTickets`, `getTicket`, `createTicket`, `attachTicketEvidence`, `chat`, `faqSource` | Incident = ticket workaround |
| Promotions | `promotions`, `claimPromotion` | Render defensively; hide when empty |
| GPS | `getGpsLatest`/`getGpsHistory` exist in client | **Do not surface as customer live tracking** until backend permission for CUSTOMER is verified against `docs/api-contract.md`; current UI copy says GPS is STAFF/MANAGER-only |

## 7. Acceptance criteria (implementation phase)

- [ ] `npm run build` in `frontend/` passes with 0 errors.
- [ ] Routes above render at 375px, 768px, 1280px with no horizontal scroll,
      nothing hidden behind bottom nav/topbar, visible focus, reduced-motion OK.
- [ ] Overview correct in all four states: no rental / `RESERVED` (live
      countdown, direction link) / `IN_RENT` / `RETURN_PENDING`; wallet/KYC
      blocks degrade independently on API error.
- [ ] Topbar wallet pill + conditional KYC badge + active-return chip work
      across all `/app/*` routes; bottom nav active state matches route.
- [ ] Rentals lifecycle unchanged end-to-end (reserve → cancel/hold expiry →
      GPS demo → return quote → completed invoice → review deep-link),
      including `409` messages with correct recovery links.
- [ ] Wallet top-up + filters/pagination, History filter + detail + review,
      Profile 2-step upload retry + preview, Support chat/ticket/incident
      flows behave as before; `422` field errors still map to fields.
- [ ] Leaflet maps (`/app/map`, return picker, GPS demo) render correctly
      after shell changes; no transform/filter above map panes.

## 8. Explicitly deferred (needs separate spec/backend verification)

- Real customer GPS tracking (`getGpsLatest` permission for CUSTOMER role).
- Nearest-station suggestions (needs geolocation UX + coords in payload).
- Promotion claim flow on dashboard (beyond snapshot display).
- Any endpoint, schema, or pricing/status-state changes.
