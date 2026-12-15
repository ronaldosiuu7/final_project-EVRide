# AGENTS.md — EVRide Coding & Engineering Guidelines

Behavioral guidelines to reduce common LLM coding mistakes across the full-stack **EVRide** repository (`frontend/`, `backend/`, `docs/`, `design-system/`, `deploy/`), adapted from `multica-ai/andrej-karpathy-skills`.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks (e.g., single-line typo fixes), use judgment.

---

## Repository Map & Architecture

Consult this map before searching or opening files so you touch only what is relevant:

- **`frontend/` (React + Vite):**
  - `src/features/landing/` — Public landing page (`/`), hero, quick finder, station/vehicle catalogs, station drawer, auth modal, expandable sections.
  - `src/features/map/` — Interactive TNGo-style Leaflet station map (`/map`, `/app/map`), search bar, Haversine distance helpers.
  - `src/features/customer/` — Authenticated customer portal (`/app/*`): guards, profile & 2-step KYC uploads, rental lifecycle & GPS demo, wallet, history, support.
  - `src/features/admin/`, `src/features/stations/`, `src/features/vehicles/`, `src/layouts/AdminLayout.jsx` — Admin dashboard and fleet/station management (`/admin/*`).
  - `src/lib/` — API client (`api.js`), auth/session rotation (`auth.jsx`), idempotency keys (`idempotency.js`), formatting, shared hooks, overlay helpers.
  - `src/styles/` — Scoped CSS (`evride-tokens.css`, `landing.css`, `customer.css`, `map.css`, `admin.css`).
  - `public/images/` — Local static image assets (`hero-evride.jpg`, `stations/`, `vehicles/`).
- **`backend/` (FastAPI + SQLAlchemy + Alembic + Pytest):**
  - `app/api/v1/` — REST routers (`analytics`, `auth`, `documents`, `files`, `fleet`, `health`, `incident_completion`, `incident_finance`, `incident_recovery`, `incidents`, `operations`, `rental_check_ins`, `rentals`, `router`, `users`, `wallets`).
  - `app/core/` — Auth configuration (`auth_config.py`), HTTP cookie/CSRF handling (`auth_http.py`), rolling sessions (`auth_sessions.py`), dependencies, standardized responses, security.
  - `app/schemas/` — Pydantic request/response contracts (source of truth for HTTP `422` validation fields).
  - `app/services/` — Domain business logic (`analytics`, `errors`, `faq`, `fleet`, `idempotency`, `incident_completion`, `incident_finance`, `incident_recovery`, `incident_rent_settlement`, `incidents`, `operations`, `promotions`, `rental_check_ins`, `rental_guards`, `rentals`, `wallets`).
  - `app/models.py`, `app/database.py`, `app/main.py` — ORM models, DB session setup, FastAPI entrypoint, background helpers (`cleanup_auth.py`, `expire_reservations.py`).
  - `database/migrations/alembic/` — Schema migrations (never hand-edit applied migration history; create new revisions via Alembic).
  - `database/seeds/` & `database/stored_database/` — Demo fixtures (`demo_fixtures.py`, `seed_demo.py`) and SQL schema dump (`database.sql`).
  - `tests/` — Pytest integration & contract test suite (`test_rental_flow.py`, `test_auth_sessions.py`, `test_rental_pricing.py`, `test_incident_checkin_flow.py`, `test_promotions.py`, `test_external_compensation.py`, etc.).
- **`docs/`, `design-system/`, & `deploy/`:**
  - `docs/` — API contracts (`api-contract.md`, `api.md`), architecture (`architecture.md`), database schema (`database.md`), requirements (`requirements.md`), v1 decisions (`v1-decisions.md`).
  - `design-system/evride/` — Master design tokens (`MASTER.md`, `tokens.css`, `tokens.json`, `pages/landing.md`).
  - `deploy/` — Deployment instructions and environment notes.

---

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them — don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.
- Check `docs/api-contract.md`, `docs/v1-decisions.md`, and `backend/app/schemas/` before changing any API payload, status code (`409`, `422`), or business state transition.

---

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.
- Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

---

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it — don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

Every changed line should trace directly to the user's request.

---

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```text
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

**Verification Commands:**
- **Frontend:** Run `npm run build` inside `frontend/` (must pass with 0 errors) and verify affected routes/viewports (`375px`, `768px`, `1280px`).
- **Backend:** Run `pytest` inside `backend/` on relevant test modules (e.g., `pytest tests/test_rental_flow.py`) after touching API routes, schemas, services, or models.
- **Full-Stack Contract:** When changing a backend endpoint or schema, verify the corresponding caller in `frontend/src/lib/api.js` and feature pages still match field names and error handling (`409` / `422`).

---

## 5. EVRide Technical Conventions

### Token & Context Efficiency (Use `graphify` & `archify` Wisely)
- **Read the map first:** If `graphify-out/GRAPH_REPORT.md` or `graphify-out/graph.json` exists, inspect it before doing broad repo searches to identify exact file dependencies (prefer `EXTRACTED` edges).
- **Read narrow slices:** Open only the relevant line ranges of target files; never dump entire directories into context.
- **Do not re-run heavy analysis tools unnecessarily:** Never re-run full `graphify` or `archify` builds for localized edits. Only run `graphify update .` after major structural changes, or `archify` when explicitly asked for architecture diagrams.

### Frontend Styling, Motion & Map Rules
- **Scoped CSS Only:** Never place custom CSS variables or global element overrides on `:root` or `body` in feature stylesheets. Scope styles to their surface container (`.landing`, `.overlay`, `.customer-app`, `.ev-map`, `.ev-explorer`, `.admin-layout`).
- **Leaflet Map Safety:** Never apply CSS `transform`, `filter`, or `perspective` on ancestors wrapping `.leaflet-container` or map panes, and ensure `map.invalidateSize()` runs when map containers toggle visibility or resize.
- **Motion & Accessibility:** Animate only GPU-composited properties (`transform`, `opacity`). Respect `@media (prefers-reduced-motion: reduce)` and preserve visible keyboard focus (`:focus-visible`).

### Backend Reliability Rules
- **Financial & State Integrity:** Preserve server-enforced idempotency (`Idempotency-Key` in `app/services/idempotency.py`), reservation expiry checks (`expire_reservations.py`), and atomic wallet/rental transitions (`app/services/rentals.py`, `wallets.py`).
- **Schema Consistency:** Keep Pydantic schemas (`app/schemas/`), SQLAlchemy models (`app/models.py`), and Alembic migrations (`database/migrations/alembic/versions/`) strictly aligned.

### Git & Local Tool Hygiene
- **Exclude Local Artifacts:** Keep local AI tooling, caches, and generated artifacts out of commits via `.git/info/exclude` (do not pollute shared `.gitignore` unless requested): `.agents/`, `.claude/`, `.workbuddy-ai/`, `.archify/`, `graphify-out/`, `frontend/graphify-out/`, `skills-lock.json`, `temp_pip_dir/`, `backend/.tmp_pip/`.
- **Git Execution Boundary:** NEVER run `git commit`, `git push`, `git reset --hard`, or branch-switching commands automatically. Leave all file modifications unstaged in the working tree so the human developer can inspect diffs, stage files, and commit/push manually.
- **Temporary Exception (Frontend Deep-Modules Refactor Only):** After human approval of the optimization plan, ONLY the Orchestrator thread may create one new implementation branch from `refactor/frontend-deep-modules` and create local checkpoint commits after each verified wave passes all gates. `git push`, `git reset --hard`, force-checkout, and any git mutation by specialist threads (T1–T6) remain strictly forbidden.
