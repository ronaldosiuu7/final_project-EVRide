# Backend — FastAPI

Nền tảng REST API bằng Python/FastAPI. Backend có health/auth/users/documents/files cùng các luồng trạm, xe, bảng giá, ví demo, khuyến mãi và thuê/nhận/trả/quyết toán. PostgreSQL được cấu hình cho Alembic, ORM và seed tiện ích; health endpoint vẫn không cần kết nối database.

Module operations và sự cố đã có danh sách kiểm tra 24 giờ (`/rental-check-ins`), ticket/ảnh bằng chứng, bảo trì dùng chung (`/maintenance-orders`), GPS demo, review, FAQ 12 câu có nguồn, 3 API báo cáo doanh thu/tài chính (`/analytics/*`) và luồng sự cố thu gọn (`POST /rental-incidents/{id}/verify`, thu hồi/về trạm kèm trạng thái xe, giải phóng xe, quyết toán thuê/hoàn cọc dư, ghi nhận bồi thường ngoài hệ thống qua `POST /rental-incidents/{id}/compensation/external-settlement`). Xem [hợp đồng API](../docs/api-contract.md).

## Cài đặt và chạy

Yêu cầu Python 3.10 trở lên (đã kiểm tra với Python 3.13) và pip. Chạy các lệnh từ thư mục gốc của repo.

### Windows PowerShell

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 --env-file .env
```

### macOS / Linux

```bash
cd backend
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
cp .env.example .env
.venv/bin/python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 --env-file .env
```

Các lệnh gọi trực tiếp Python trong môi trường ảo nên không cần activate. Chỉ tạo `.venv`, cài dependency và sao chép `.env` khi thiết lập lần đầu; giữ `.env` đã chỉnh sửa khi chạy lại. Dừng server bằng `Ctrl+C`. Nếu cổng 8000 đang được dùng, đổi `--port` và cổng trong URL tương ứng.

## Kiểm tra

- Health: <http://127.0.0.1:8000/api/v1/health> trả HTTP **200** với JSON `{"status":"ok"}`.
- Swagger UI: <http://127.0.0.1:8000/docs> (tự động tắt trả `404` khi `APP_ENV=production`), chọn `GET /api/v1/health` → **Try it out** → **Execute**.
- OpenAPI: <http://127.0.0.1:8000/openapi.json> (tự động tắt trả `404` khi `APP_ENV=production`).

Kiểm tra bằng PowerShell trong terminal khác:

```powershell
Invoke-WebRequest http://127.0.0.1:8000/api/v1/health -UseBasicParsing
```

Hoặc bằng macOS/Linux:

```bash
curl -i http://127.0.0.1:8000/api/v1/health
```

Health chỉ kiểm tra ứng dụng đang hoạt động, chưa kiểm tra cơ sở dữ liệu. Swagger UI cần mạng để tải JavaScript/CSS từ CDN mặc định của FastAPI.

## Cấu hình

Tạo file `backend/.env` từ `backend/.env.example` (xem lệnh ở phần Cài đặt và chạy), rồi thay các giá trị mẫu bằng cấu hình của môi trường bạn. Uvicorn đọc `.env` nhờ tùy chọn `--env-file`; biến đã được đặt trong môi trường hệ thống sẽ được ưu tiên.

Toàn bộ cấu hình backend được nạp, ép kiểu và kiểm tra hợp lệ tập trung qua lớp `Settings` (`app/core/settings.py`, truy cập bằng `get_settings()`). Các tầng `services/` không đọc `os.getenv` trực tiếp mà gọi qua các helper dùng chung (`demo_payments_enabled()`, `demo_gps_enabled()`, `payment_provider_name()`). Khi `APP_ENV=production`, ứng dụng sẽ **từ chối khởi động** nếu thiếu cấu hình bảo mật bắt buộc hoặc bật `DEMO_PAYMENTS_ENABLED=true` / `DEMO_GPS_ENABLED=true`.

| Biến | Ý nghĩa | Giá trị mẫu / lưu ý |
| --- | --- | --- |
| `APP_NAME` | Tên ứng dụng hiển thị trên Swagger UI. | `EVRide`; mặc định trong ứng dụng cũng là `EVRide`. |
| `APP_ENV` | Môi trường chạy (`development`, `test`, `production`). | `development` ở local; `production` bắt buộc HTTPS origin, cookie `Secure`, `ALLOWED_HOSTS`, `REDIS_URL` (hoặc `ALLOW_IN_MEMORY_RATE_LIMIT=true`), **cấm bật `DEMO_PAYMENTS_ENABLED`/`DEMO_GPS_ENABLED`**, bật `HSTS` và tắt `/docs`/`/redoc`/`/openapi.json`. |
| `LOG_LEVEL` | Mức log JSON có cấu trúc (`DEBUG`, `INFO`, `WARNING`, `ERROR`, `CRITICAL`). | Mặc định `INFO`. |
| `DB_HOST` | Địa chỉ máy chủ PostgreSQL. | `localhost` (hoặc `127.0.0.1`) nếu database chạy trên máy đang chạy backend. |
| `DB_PORT` | Cổng PostgreSQL. | `5432`, cổng mặc định của PostgreSQL. |
| `DB_NAME` | Tên database PostgreSQL cần kết nối. | Mặc định mẫu `evride_db`; thay bằng tên database đã tạo. |
| `DB_USER` | Tài khoản PostgreSQL dùng để kết nối. | Mặc định mẫu `postgres`; thay bằng tài khoản có quyền truy cập database. |
| `DB_PASSWORD` | Mật khẩu của tài khoản PostgreSQL. | Thay giá trị hướng dẫn trong file mẫu bằng mật khẩu của bạn; không commit mật khẩu thật. |
| `JWT_SECRET_KEY` | Khóa bí mật ký Access JWT (HS256, tối thiểu 32 byte ngẫu nhiên). | Sinh bằng `python -c "import secrets; print(secrets.token_urlsafe(48))"`. |
| `JWT_ISSUER` / `JWT_AUDIENCE` | Định danh issuer và audience của Access JWT. | `evride-api` / `evride-web`. |
| `REFRESH_REPLAY_KEYS` | Khóa Fernet (hỗ trợ danh sách phân tách dấu phẩy khi xoay khóa) mã hóa kết quả replay trong grace. | Sinh bằng `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`. |
| `REFRESH_GRACE_SECONDS` | Thời gian ân hạn (1..60 giây) cho phép replay kết quả refresh khi mất gói tin mạng. | `15` |
| `AUTH_ORIGINS` | Danh sách Origin được phép gọi auth và CORS (phân tách dấu phẩy, không dùng `*`). | Local: `http://localhost:5173`; Production: `https://thuexedien.me`. |
| `AUTH_COOKIE_SECURE` | Cờ `Secure` cho refresh cookie (`true` hoặc `false`). | Local HTTP: `false`; Production HTTPS: `true`. |
| `ALLOWED_HOSTS` | Danh sách `Host` hợp lệ cho `TrustedHostMiddleware` (phân tách dấu phẩy). | **Bắt buộc ở `production`** (cấm `*`, ví dụ `api.thuexedien.me`); local mặc định cho `localhost`, `127.0.0.1`, `[::1]`, `testserver` và host từ `AUTH_ORIGINS`. |
| `PAYMENT_PROVIDER` | Nhà cung cấp thanh toán cấu hình qua interface `PaymentProvider`. | Mặc định `demo` (V1 chỉ hỗ trợ provider mô phỏng). |
| `DEMO_PAYMENTS_ENABLED` | Bật tạo và duyệt yêu cầu nạp ví mô phỏng; không kết nối cổng thanh toán thật. | Mặc định `false`; chỉ bật cho môi trường demo được kiểm soát và **bị chặn cứng ở `APP_ENV=production`** (tra cứu và từ chối không cần cờ này). |
| `DEMO_GPS_ENABLED` | Bật endpoint ghi tọa độ GPS mô phỏng (`POST /api/v1/rentals/{id}/gps`). | Mặc định `false`; chỉ hoạt động khi `APP_ENV` thuộc `development` hoặc `test`, **bị chặn cứng ở `APP_ENV=production`**. |
| `REDIS_URL` | Địa chỉ kết nối Redis cho Bloom Filter lọc email đăng nhập và Rate Limiter nguyên tử. | `redis://127.0.0.1:6379/0`; nếu để trống ở local, Bloom Filter fallback về PostgreSQL còn Rate Limiter dùng RAM nội bộ (`InMemoryRateLimiter`); ở `production` **bắt buộc** trừ khi bật `ALLOW_IN_MEMORY_RATE_LIMIT=true`. |
| `LOGIN_BLOOM_CAPACITY` / `LOGIN_BLOOM_ERROR_RATE` | Sức chứa dự kiến và tỷ lệ false-positive của Bloom Filter trên Redis Bitmap. | Mặc định `1000000` / `0.01` (~1.14 MB RAM Redis). |
| `LOGIN_RATE_LIMIT_MAX_ATTEMPTS` / `LOGIN_IP_RATE_LIMIT_MAX_ATTEMPTS` / `LOGIN_EMAIL_RATE_LIMIT_MAX_ATTEMPTS` / `LOGIN_RATE_LIMIT_WINDOW_SECONDS` | Số lần đăng nhập sai tối đa theo `(IP, email)`, theo `IP`, theo `email` độc lập và cửa sổ thời gian (giây). | Mặc định `5` / `20` / `15` / `60`. |
| `ALLOW_IN_MEMORY_RATE_LIMIT` | Cho phép chạy Rate Limiter RAM nội bộ trong `production` khi không có Redis (chỉ dùng cho 1 worker). | Mặc định `false`. |
| `REGISTER_` / `REFRESH_` / `CHANGE_PASSWORD_` / `UPLOAD_` / `ANALYTICS_` / `CHATBOT_RATE_LIMIT_MAX_ATTEMPTS` | Ngưỡng giới hạn tần suất (số request / 60 giây; hỗ trợ thêm `*_WINDOW_SECONDS`) cho các endpoint nhạy cảm. | Mặc định `10` / `30` / `5` / `20` / `30` / `30`. |

Để bật nhanh Redis ở local (từ thư mục gốc repo) và đồng bộ lại Bloom Filter sau khi seed:

```powershell
docker compose -f deploy/docker/compose.redis.yaml up -d
cd backend
.\.venv\Scripts\python.exe -m app.sync_login_bloom
```

Hoặc chạy trọn bộ Backend (đóng gói từ `backend/Dockerfile`, user non-root, `--no-server-header`) cùng Redis nội bộ bằng Docker Compose:

```powershell
$env:REDIS_PASSWORD = "dev-redis-pass"
docker compose -f deploy/docker/compose.backend.yaml up -d --build
```

`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` và `DB_PASSWORD` được dùng để tạo kết nối trong `app/database.py`; khi thiếu biến bắt buộc, module này báo lỗi. Health endpoint hiện tại chỉ kiểm tra ứng dụng hoạt động, không kiểm tra kết nối database. Prefix `/api/v1` được khai báo tại `app/api/v1/router.py`; `/docs` và `/openapi.json` nằm ngoài prefix này.

`.gitignore` ở gốc repo đã loại trừ `.venv/`, `.env`, các biến thể `.env.*`, cache Python và log, đồng thời giữ `.env.example` trong Git. Chỉ lưu cấu hình/mật khẩu thật trong `.env` ở máy của bạn, không đưa chúng vào file mẫu hoặc commit lên Git.

## Migration, dữ liệu demo và fixture dùng chung

Chỉ chạy seed trên PostgreSQL local đã được cấu hình trong `backend/.env`. Revision mới nhất phải được áp dụng trước; migration sẽ dừng nếu dữ liệu legacy cần chuyển đổi chưa được xử lý. Seed chỉ chạy khi có cờ xác nhận và host là loopback; tất cả tài khoản, giấy tờ, trạm, xe, giá, giao dịch thuê và mã giảm giá đều là dữ liệu giả. Không dùng chung mật khẩu demo với môi trường thật.

```powershell
cd backend
.\.venv\Scripts\python.exe -m alembic current
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m database.seeds.seed_demo --allow-demo-seed
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Kiểm thử tự động cho cơ chế Rolling Session & Refresh Token Rotation (yêu cầu cài `requirements-dev.txt` và một database PostgreSQL riêng có tên kết thúc bằng `_test`):

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
$env:TEST_DATABASE_URL = 'postgresql+psycopg://test_user:YOUR_TEST_PASSWORD@localhost:5432/evride_test'
.\.venv\Scripts\python.exe -m pytest tests/test_auth_sessions.py -q
```

Tác vụ bảo trì CLI chạy từ thư mục `backend/`: `app.cleanup_auth` (xóa `replay_ciphertext` đã qua grace và phiên kết thúc quá 30 ngày), `app.expire_reservations` (quét hết hạn lượt `RESERVED` quá 30 phút), `app.cleanup_idempotency` (dọn bản ghi idempotency hết hạn TTL) và `app.sync_login_bloom` (đồng bộ Redis Bloom Filter):

```powershell
.\.venv\Scripts\python.exe -m app.cleanup_auth
.\.venv\Scripts\python.exe -m app.expire_reservations
.\.venv\Scripts\python.exe -m app.cleanup_idempotency
.\.venv\Scripts\python.exe -m app.sync_login_bloom
```

Trên macOS/Linux, thay Python executable bằng `.venv/bin/python`. Chạy lại seed cập nhật các bản ghi có ID/email/mã fixture ổn định, không thêm bản sao; lịch sử giá và audit điều chuyển được insert một lần. Toàn bộ script và fixture seed nằm trong `database/seeds/`; fixture chung được script seed và `tests/test_demo_fixtures.py` dùng.

Seed tạo CUSTOMER có CCCD `PENDING`, đã `VERIFIED` và chưa nộp giấy tờ; STAFF/MANAGER, ví và 6 mã giảm giá (như `FELIZ2500` cho `VinFast Feliz S`, `QUANTUM15` cho `Dat Bike Quantum S2`, `HANOI10`, `HANOI5000`); 7 trạm tại nội thành Hà Nội (một trạm đầy tại Hồ Hoàn Kiếm, một trạm còn đúng một chỗ trả tại Hồ Tây); 30 xe thuộc 5 mẫu xe máy điện thật ở nhiều trạng thái; 24 chuyến/hóa đơn lịch sử từ tháng 3 đến tháng 11 năm 2026. Tài khoản demo dùng email `@example.com`; mật khẩu giả chung được lệnh seed in ra sau khi chạy. Các hash mật khẩu fixture chỉ phục vụ demo, không dùng làm thông tin xác thực production.

## Cấu trúc

| Thư mục | Trách nhiệm |
| --- | --- |
| `app/main.py` | Khởi tạo FastAPI, chuỗi middleware bảo mật (`SecurityHeaders`, `TrustedHost`, `CORS`, `UploadSizeLimit`, `NullByteGuard`), handler lỗi toàn cục `500 INTERNAL_ERROR` và tắt `/docs`/`/redoc`/`/openapi.json` ở `production`. |
| `app/api/v1/` | Router `/api/v1`: auth, users, documents/files, fleet, wallets, promotions, rentals, operations, rental_check_ins, incidents (`incidents`, `incident_recovery`, `incident_finance`, `incident_completion`) và analytics. |
| `app/core/` | Cấu hình môi trường (`auth_config`), bảo mật/phiên (`security`, `auth_sessions`, `auth_http`, `dependencies`), kiểm soát đầu vào (`validation`: `SafeAPIRoute`, `PathID`, `PageQuery`, NUL/1 MiB JSON guard), chống brute-force & giới hạn tần suất (`login_guard`, `rate_limit`) và chuẩn hóa response (`responses`). |
| `app/database.py` | Cấu hình kết nối PostgreSQL. |
| `app/models.py` | SQLAlchemy ORM; migration nằm ở `database/migrations/` tính từ backend. |
| `app/schemas/` | Pydantic request/response cho API. |
| `app/services/` | Quy tắc nghiệp vụ, tính giá/khuyến mãi, idempotency và giao dịch ví/thuê. |
| `database/seeds/` | Script seed idempotent, fixture dữ liệu demo và hướng dẫn; chỉ cho phép PostgreSQL loopback đã ở Alembic head. |
| `tests/` | 28 file kiểm thử tự động (`pytest`/`unittest`) gồm auth/sessions, rental flow, incidents, top-up approval, migrations, domain fixes, login guard, rate limiting (`test_rate_limiting.py`), gia cố bảo mật 3 nhóm (`test_security_group1..3.py`), pricing, promotions, schemas, demo fixtures và ranh giới service cho SPEC-05 A/B/C; kiểm thử tích hợp DB cần PostgreSQL riêng (`_test`). |

## Các luồng nghiệp vụ

| Luồng | Endpoint chính |
| --- | --- |
| Trạm/xe/bảng giá/điều chuyển | `/stations`, `/vehicles`, `/prices` |
| Ví và khuyến mãi | `/wallets` (`me`, `me/transactions`, `me/topups`), `/wallet-topup-requests*`, `/promotions`, `/users/me/promotions` |
| Giữ xe và vòng đời thuê | `/rentals`, pickup, initiate-return, return-quote, return |
| Ticket, ảnh và bảo trì | `/support-tickets`, `/files`, `/maintenance-orders` (hỗ trợ `incident_id` cho sự cố); upload intent/URL ký trong contract chưa đầy đủ |
| GPS, review và FAQ | `/rentals/{id}/gps`, `/rentals/{id}/review`, `/faq`, `/faq/sources/{source_id}`, `/chatbot/messages` |
| Kiểm tra 24 giờ & sự cố | `/rental-check-ins*`, `/rentals/{id}/incident/intake`, `/rental-incidents*` (verify, recovery/arrival/release-vehicle, settle-rent, deposit/refund, `compensation/external-settlement`, close); xem [contract](../docs/api-contract.md) |
| Báo cáo thống kê | `/analytics/revenue`, `/analytics/financial-summary`, `/analytics/revenue-details` |

Mọi thay đổi tài chính được xử lý trong transaction PostgreSQL; các endpoint ghi được contract gắn `I` yêu cầu `Idempotency-Key`. Nạp tiền ví dùng tiền mô phỏng và qua quy trình phê duyệt (`POST /wallets/me/topups` tạo yêu cầu `PENDING`, `STAFF`/`MANAGER` duyệt hoặc từ chối qua `/wallet-topup-requests/{id}/approve|reject`); tạo và duyệt trả `503 FEATURE_NOT_ENABLED` nếu `DEMO_PAYMENTS_ENABLED` không bật. Xem chi tiết tại [tài liệu bàn giao nạp ví](../docs/topup-approval-handover.md).

GPS demo chỉ ghi khi `DEMO_GPS_ENABLED` bật và `APP_ENV` thuộc `development` hoặc `test`; code đánh dấu
dữ liệu cũ khi quá 60 giây hoặc chưa có điểm. Đây không phải ngưỡng cảnh báo
chuyến dài 24 giờ và không là bằng chứng kết luận mất xe. Thư mục module dự
kiến không phản ánh vị trí code services hiện tại.
