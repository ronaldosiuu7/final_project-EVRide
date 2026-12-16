# Kiến trúc hệ thống EVRide

EVRide là hệ thống cho thuê xe máy điện theo trạm, sử dụng React (Frontend), FastAPI (Backend), PostgreSQL 16 và Redis (Login Bloom Filter & Atomic Rate Limiter).

```text
Trình duyệt (React)
        |
        | HTTP / JSON (REST API + HttpOnly Refresh Cookie)
        v
Middleware Bảo mật & Kiểm soát đầu vào (core/middleware.py, core/validation.py)
  RequestId -> SecurityHeaders -> TrustedHost -> CORS -> UploadSizeLimit -> NullByteGuard -> SafeAPIRoute
        |
        v
API (FastAPI — backend/app/api/v1/) <---> Redis (Bloom Filter & Atomic Rate Limiter + RAM Fallback)
        |
        | Router -> Service -> Unit of Work (uow.py) -> SQLAlchemy Session
        v
PostgreSQL 16 (backend/app/models.py, Alembic migrations)
```

Mã nguồn backend hiện tổ chức tại `backend/app/api/v1/` (routers, không import chéo nhau ngoài `router.py`), `backend/app/api/helpers.py` (lớp bọc HTTP mỏng `write_response`/`financial_write` cho `services/uow.py`), `backend/app/schemas/`, `backend/app/services/`, `backend/app/core/` (dependencies `DB`/`Actor`/`Staff`/`Customer`/`Manager`/`IdempotencyKey`, middleware bảo mật, auth, rate limit, validation), `backend/app/models.py` và `backend/app/database.py`. Chính sách nghiệp vụ đối chiếu tại [v1-decisions.md](v1-decisions.md) và [api-contract.md](api-contract.md).

## 1. Bất biến giao dịch và thứ tự khóa toàn cục (Global Lock Order)

- `app/services/rentals.py` sở hữu vòng đời chuyến thuê thông thường: `reserve`, `lazy expiration`, `cancel`, `pickup`, `initiate-return`, `return-quote` và `settle_return`.
- Mọi thao tác nghiệp vụ tuân thủ thứ tự khóa dòng (`SELECT ... FOR UPDATE`):
  **`station → customer(users) → wallet → vehicle → rental → incident`** (khóa nhiều dòng cùng nhóm theo `id` tăng dần; chỉ khóa các tài nguyên thực sự cần cho thao tác). Sau khi giành khóa phải đọc lại dữ liệu và dùng giờ thực tế của PostgreSQL (`clock_timestamp()`) để xét hạn giữ chỗ/báo giá.
- Mỗi thao tác nguyên tử có một chủ sở hữu transaction. Lỗi trước khi commit sẽ rollback toàn bộ thay đổi của thao tác; tiếp nhận xe trả (`initiate-return`) và quyết toán trả xe (`return`) là hai transaction độc lập theo hợp đồng API.
- Các endpoint ghi có gắn `I` sử dụng chung bảng `idempotency_records`: gửi lại cùng `Idempotency-Key` và cùng request body sẽ replay nguyên HTTP status/payload; cùng key nhưng khác body trả `409 IDEMPOTENCY_CONFLICT`.
- Các service `fleet.py`, `operations.py`, `promotions.py`, `files.py`, `wallets.py` chỉ sửa tài nguyên thuộc phạm vi của mình; điều chuyển xe ghi `vehicle_move_audits` trong cùng transaction với cập nhật vị trí xe.
- Luồng phê duyệt nạp ví (`wallets.py`) khóa theo thứ tự `customer (users) → wallet → wallet_topup_requests`, bảo toàn tính nguyên tử giữa cập nhật `wallets.balance`, tạo `WalletTransaction TOPUP SUCCESS`, chuyển trạng thái `APPROVED` và ghi `AuditLog`.

## 2. Ranh giới phân hệ sự cố và kiểm tra 24 giờ

- **Danh sách cần kiểm tra 24 giờ (`app/services/rental_check_ins.py`):** Truy vấn trực tiếp các chuyến `IN_RENT` đến lịch kiểm tra (`COALESCE(rentals.next_check_at, rentals.actual_start_time + INTERVAL '24 hours') <= clock_timestamp()`) và chưa có hồ sơ sự cố đang mở. `GET /api/v1/rental-check-ins` chỉ đọc; `POST /api/v1/rental-check-ins/{rental_id}` ghi nhận `CONTINUE_RENTAL`, `NO_ANSWER` (đặt lịch thử lại ở `rentals.next_check_at`), hoặc `ESCALATE` (tạo ticket + mở hồ sơ sự cố nguyên tử trong cùng transaction). Không sử dụng worker quét cảnh báo nền.
- **Điều phối sự cố (`incidents.py`, `incident_recovery.py`, `incident_finance.py`, `incident_completion.py`):**
  - Tiếp nhận (`intake`) mở hồ sơ `rental_incidents` ở trạng thái `INVESTIGATING` (không qua bước phân công `assign` bắt buộc) và chuyển xe sang `SUSPECTED_STOLEN` trong khi `rental` giữ `IN_RENT`.
  - Xác minh (`verify` bởi `MANAGER`):
    - `FALSE_ALARM`: hồ sơ chuyển `DISMISSED`; nếu khách tiếp tục thuê thì xe về `RENTED`, `rental` giữ `IN_RENT` và đồng bộ `rentals.next_check_at`.
    - `LOSS_THEFT`: hồ sơ chuyển `CONFIRMED`, cả `rental` và `vehicle` chuyển `STOLEN`, chốt `billing_cutoff_at` theo thời điểm server nhận báo cáo hợp lệ.
    - `ABANDONMENT`: hồ sơ chuyển `CONFIRMED`, `rental` chuyển `INCIDENT_PENDING`, `vehicle` chuyển `SUSPECTED_STOLEN` (hoặc `MAINTENANCE` khi thu hồi); chốt `billing_cutoff_at = recovered_at`.
  - Thu hồi thực địa (`recovery`) và đưa xe về trạm (`arrival`, kèm đánh giá ban đầu `condition`: `INTACT` | `REPAIRABLE` | `UNREPAIRABLE`) là hai sự kiện riêng. Chỉ `arrival` mới khóa trạm, kiểm tra sức chứa và cập nhật `current_station_id`.
  - Bảo trì xe sự cố dùng chung endpoint `POST /api/v1/maintenance-orders` với tham số tùy chọn `incident_id` (`maintenance_orders.incident_id`). Sau khi phiếu bảo trì đạt `COMPLETED`, `MANAGER` gọi `POST /api/v1/rental-incidents/{id}/release-vehicle` để ghi nhận `rentals.vehicle_released_at` và mở xe `AVAILABLE` cho khách mới thuê, độc lập với công nợ của khách cũ.
  - **Tách bạch tiền thuê/cọc và bồi thường ngoài hệ thống:**
    - Tiền thuê quyết toán qua `settle-rent` (dùng `Decimal`/`NUMERIC`, cấn `deposit_held` vào tiền thuê và ghi nhận doanh thu thuê một lần tại `rent_settled_at`); phần cọc dư chỉ dùng để hoàn về ví qua `deposit/refund`.
    - Định giá, thương lượng, tranh chấp và thanh toán/hoàn trả bồi thường diễn ra **ngoài hệ thống**. Backend chỉ ghi nhận kết quả xác nhận cuối cùng qua một endpoint `POST /api/v1/rental-incidents/{id}/compensation/external-settlement`, không tạo giao dịch ví hay thay đổi tiền cọc/doanh thu thuê.
    - Hồ sơ chỉ đóng (`close` -> `rental.status = CLOSED_INCIDENT`, `incident.status = CLOSED`) khi đã `settle-rent`, `deposit_held = 0.00`, và đã ghi nhận kết quả + thanh toán bồi thường ngoài hệ thống (`compensation_assessed_amount` và `compensation_settled_at` khác `NULL`). Thu hồi xe sau khi đã `CLOSED_INCIDENT` chỉ cập nhật thông tin thu hồi trên hồ sơ cũ, không mở lại `rental` hoặc tính lại tiền thuê.

## 3. Xác thực, quản lý phiên và thứ tự khóa Auth

- `app/core/auth_sessions.py` là service duy nhất sở hữu transaction tạo, xoay vòng và thu hồi phiên (`user_sessions`, `refresh_tokens`), đổi mật khẩu và cập nhật trạng thái tài khoản.
- **Thứ tự khóa thao tác Auth:** `users (theo id tăng dần) → user_sessions (theo id tăng dần) → refresh_tokens (theo generation tăng dần)`.
- **Khóa cho `PATCH /api/v1/users/{id}` (`update_account`):** Lấy `pg_advisory_xact_lock(67401, 1)` trước, sau đó khóa `actor` và `target` trong `users` theo `id` tăng dần rồi khóa `user_sessions`, ngăn hai `MANAGER` đồng thời tự khóa/hạ quyền làm mất `MANAGER` hoạt động cuối cùng.
- Dependency `get_current_user` chỉ đọc (`SELECT` với `populate_existing=True`), kiểm tra tài khoản `ACTIVE` và phiên còn hiệu lực, không giữ khóa dòng trước khi đi vào luồng nghiệp vụ.
- **Bảo vệ đăng nhập & Rate Limiting (`app/core/login_guard.py`, `app/core/rate_limit.py`):**
  - Luồng đăng nhập áp dụng Rate Limiter 3 tầng — theo `(IP, email)` (`5/60s`), theo `IP` (`20/60s`) và theo `email` độc lập (`15/60s`) — chạy bằng **Lua script nguyên tử trên Redis** (`INCR` + `EXPIRE`), kết hợp **Redis Bitmap Bloom Filter** (có cơ chế fail-safe `_bloom_dirty` khi `register_email` lỗi Redis) và dummy bcrypt chống timing attack.
  - `EndpointRateLimiter` bảo vệ các endpoint nhạy cảm (`/auth/register`, `/auth/refresh`, `/users/me/change-password`, `/files/upload`, `/analytics/*`, `/chatbot/messages`), trả `429 RATE_LIMITED` kèm `Retry-After` (được expose qua CORS). Khi Redis tạm gián đoạn, tự động chuyển sang `InMemoryRateLimiter` có giới hạn bộ nhớ (`max_keys=10_000`). Trong `APP_ENV=production`, thiếu `REDIS_URL` sẽ dừng khởi động trừ khi bật tường minh `ALLOW_IN_MEMORY_RATE_LIMIT=true`.
  - Đổi mật khẩu sai `current_password` đủ ngưỡng (mặc định 5 lần/60s) tự động thu hồi phiên hiện tại với lý do `CHANGE_PASSWORD_BRUTE_FORCE`.
- **Chuỗi Middleware bảo mật & Kiểm soát đầu vào (`app/core/middleware.py`, `app/core/validation.py`, đăng ký tại `app/main.py`):**
  - `RequestIdMiddleware` đặt ngoài cùng: nhận `X-Request-ID` hợp lệ (`^[A-Za-z0-9_-]{8,64}$`) hoặc sinh `req_<12 hex>`, lưu vào `ContextVar` (`app/core/request_context.py`) và `request.state.request_id`, echo lại header `X-Request-ID` (đã expose qua CORS) và ghi access log JSON không chứa query string.
  - `SecurityHeadersMiddleware` gắn `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `CSP: default-src 'none'; frame-ancestors 'none'`, `HSTS` ở `production`, và `Cache-Control: private, no-store` cho toàn bộ nhóm endpoint chứa dữ liệu người dùng/tài chính/file.
  - `TrustedHostMiddleware` kiểm tra `Host` theo `ALLOWED_HOSTS` (bắt buộc ở `production`, cấm wildcard `*`); tắt `/docs`, `/redoc`, `/openapi.json` khi `APP_ENV=production`.
  - `UploadSizeLimitMiddleware` (10 MiB + 256 KiB multipart), `NullByteGuardMiddleware` (chặn `\x00`/`%00`), `SafeAPIRoute` (trần JSON body 1 MiB, kiểm tra `MAX_BIGINT`/`MAX_PAGE`), và global `Exception` handler chuẩn hóa lỗi `500 INTERNAL_ERROR` không lộ stack trace.
  - `app/services/faq.py` phục vụ nguồn trích dẫn từ `PUBLIC_POLICY_SOURCES` tĩnh trong mã nguồn (không đọc trực tiếp tài liệu kỹ thuật nội bộ trên đĩa).

## 4. Tác vụ nền (Background CLI Tasks)

Backend hiện duy trì 4 tác vụ CLI chạy từ thư mục `backend/`:
1. `python -m app.cleanup_auth`: Xóa `replay_ciphertext` đã qua thời gian grace (15 giây) và dọn các phiên đăng nhập đã kết thúc (`revoked`/`expired`) quá 30 ngày.
2. `python -m app.expire_reservations`: Quét theo lô các lượt `RESERVED` đã quá hạn `expires_at` để chuyển sang `EXPIRED` và giải phóng xe sớm (bổ trợ cho cơ chế Lazy Expiration trong từng request đặt/nhận xe).
3. `python -m app.cleanup_idempotency`: Dọn các bản ghi `idempotency_records` đã quá hạn TTL (`expires_at`).
4. `python -m app.sync_login_bloom`: Đồng bộ email đang hoạt động từ PostgreSQL vào Redis Bloom Filter (khi bật `REDIS_URL` cho cơ chế Login Guard).

## 5. Xử lý lỗi thống nhất (Error Handling)

- Toàn bộ lỗi nghiệp vụ trong `services/`, `core/` và `api/v1/` đều dùng duy nhất **`ServiceError`** (`app/core/errors.py`, re-export tại `app/services/errors.py` để giữ tương thích test). Ngoại lệ duy nhất ở tầng framework là `SafeAPIRoute` (`app/core/validation.py`) và các phản hồi sớm ASGI trong `app/core/middleware.py`.
- `ServiceError` kế thừa `fastapi.HTTPException` (hỗ trợ tham số `headers`, ví dụ `BEARER_CHALLENGE` cho `401` và `Retry-After` cho `429`), giúp tương thích ngược với code/test bắt `HTTPException` và bảo toàn hành vi `return ServiceError(...)` trong `core/auth_sessions.py` (commit thu hồi phiên trước khi raise lỗi `REFRESH_REUSED`).
- **Quy ước bắt buộc khi dùng `ServiceError`:**
  - Luôn đọc `.code`, `.message` hoặc `.detail`; không dùng `str(error)`.
  - Nếu cần bắt riêng `HTTPException`, phải đặt `except ServiceError` trước vì `ServiceError` là lớp con của `HTTPException`.
  - Handler `ServiceError` trong `app/main.py` trả nguyên `exc.headers` kèm `Cache-Control: no-store`, `Pragma: no-cache` và JSON envelope `{error: {code, message}, meta: {request_id, server_time}}`.

## 6. Quan sát hệ thống, Logging & AuditLog (Observability)

- **Request ID xuyên suốt:** `RequestIdMiddleware` gán một `request_id` duy nhất cho mỗi HTTP request (lưu trong `request_id_var` và `request.state.request_id`). `make_response()`, `make_list_response()`, các middleware lỗi sớm (`413`/`422`) và mọi exception handler (kể cả `500`) đều dùng chung giá trị này.
- **Structured JSON Logging (`app/core/logging.py`):** Dùng thư viện chuẩn `logging` + `JsonFormatter` xuất 1 dòng JSON/bản ghi (`ts`, `level`, `logger`, `msg`, `request_id`, kèm `method`, `path`, `status`, `duration_ms`, `user_id` cho access log). Mức log cấu hình qua `LOG_LEVEL` (mặc định `INFO`). Hàm `redact()` che đệ quy mật khẩu, token, `Bearer ...`, `Cookie`, `document_number` và thông tin xác thực trong `REDIS_URL` trước khi ghi log hoặc lưu `AuditLog`.
- **AuditLog đầy đủ (`app/core/audit.py`, `app/models.py`):**
  - Cột `AuditLog.request_id` được tự động điền từ `current_request_id()` qua SQLAlchemy event `before_insert` khi còn `None` (giá trị gán tay được ưu tiên; ngoài ngữ cảnh HTTP/CLI là `NULL`; nếu dùng Core bulk `insert(AuditLog)` phải tự truyền).
  - Các sự kiện bảo mật được ghi đầy đủ: `AUTH_LOGIN_SUCCESS`, `AUTH_LOGIN_FAILED` (ghi trên session độc lập, `actor_id = NULL`, chỉ lưu `email_hash` SHA-256 24 ký tự), `AUTH_LOGIN_LOCKED`, `AUTH_REFRESH_REUSE`, `AUTH_LOGOUT`, `AUTH_REGISTER`, `AUTH_PASSWORD_CHANGED`, `USER_STAFF_CREATED`, `USER_UPDATED`, `DOCUMENT_SENSITIVE_VIEWED`, `DOCUMENT_VERIFIED`, `DOCUMENT_REJECTED` (không lưu `document_number`) và `FILE_DOWNLOADED_BY_STAFF`.

## 7. Ranh giới Router → Service → UoW

- **Quy tắc tầng API (`backend/app/api/v1/`):** Router chỉ thực hiện 4 việc: parse/validate input theo schema, áp dependency xác thực/phân quyền (`get_current_user`, `require_role`), gọi một hàm nghiệp vụ ở tầng `services/` (hoặc `core/auth_sessions.py`), và dựng HTTP response (`make_response`, `make_list_response`, `FileResponse`). Router không tự viết truy vấn `select`, khóa `with_for_update`, hay gọi `db.add`/`db.commit`/`db.rollback`.
- **Quy tắc tầng Service (`backend/app/services/`):** Sở hữu toàn bộ truy vấn, kiểm tra quyền sở hữu tài nguyên (IDOR), thứ tự khóa dòng, ranh giới transaction và ghi `AuditLog`. Service không import trực tiếp `fastapi` hoặc `starlette` (phụ thuộc gián tiếp duy nhất qua `ServiceError`). Với endpoint `async` cần chạy thao tác đĩa/DB ngoài event loop (ví dụ `POST /api/v1/files/upload`), router gọi `await run_in_threadpool(files_service.persist_upload, ...)` tới hàm đồng bộ của service.
- **Unit of Work (`backend/app/services/uow.py`):** Điều phối vòng đời transaction ghi dùng chung (`run_write`): chạy `prepare()` khóa tài nguyên theo Global Lock Order → kiểm tra/tạo `idempotency_records` (rollback nhả khóa nếu replay) → `execute()` → `db.flush()` → `encode(make_response(result))` → hoàn tất idempotency → `db.commit()`, rollback và ánh xạ các `IntegrityError` đã biết (`uq_maintenance_orders_active_vehicle`, `uq_file_attachments_file`) sang `ServiceError 409`. Tầng `backend/app/api/helpers.py` chỉ giữ lớp bọc HTTP mỏng (`write_response` truyền `jsonable_encoder` và `financial_write`).
- **Điều phối giao dịch thuê xe (`backend/app/services/rentals.py`):** Các hàm `*_tx` dùng helper nội bộ `_run_idempotent_rental_write` trả `WriteResult` để giữ nguyên thứ tự `begin_idempotent_request` trước khóa nội bộ, `run_with_deadlock_retry`, và cơ chế lưu lỗi vào `idempotency_records` khi có `LAZY_EXPIRATION_FLAG` (`finalize_idempotent_error`).
- **Các module service hiện có (`backend/app/services/`):**
  - Điều phối & nền tảng: `uow.py`, `idempotency.py`, `tx_retry.py`, `errors.py`, `payment_provider.py`.
  - Nhóm router đã tách sạch 0 thao tác DB (SPEC-05 Đợt A & Đợt C): `auth.py`, `users.py`, `documents.py`, `files.py`, `rentals.py`, `rental_guards.py`, `rental_check_ins.py`, `operations.py`, `incidents.py`, `incident_recovery.py`, `incident_finance.py`, `incident_rent_settlement.py`, `incident_completion.py`, `promotions.py`, `analytics.py`, `faq.py`.
  - Nhóm chờ tách tiếp (SPEC-05 Đợt B): `fleet.py`, `wallets.py`.
