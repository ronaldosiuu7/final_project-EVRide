# Hướng dẫn Triển khai Hệ thống EVRide (Deploy)

Tài liệu này hướng dẫn chi tiết cách đóng gói và triển khai hệ thống **EVRide** lên kiến trúc **3 máy ảo (3 VMs) trên Azure** với tên miền `thuexedien.me`, chứng chỉ HTTPS Let's Encrypt, cơ sở dữ liệu PostgreSQL 16 và cơ chế xác thực **Rolling Session & Refresh Token Rotation**.

---

## 1. Cấu trúc thư mục `deploy/`

| Thư mục / File | Nội dung |
| --- | --- |
| `docker/compose.redis.yaml` | **(Đã có trong repo)** Cấu hình Redis 7 cục bộ (`127.0.0.1:6379`) cho trường hợp chạy FastAPI trực tiếp bằng `.venv` ở local. |
| `docker/compose.backend.yaml` | **(Đã có trong repo)** Compose chạy `api` (build từ `backend/Dockerfile`) cùng `redis:7-alpine` nội bộ (không mở cổng Redis ra ngoài, có `requirepass`, `maxmemory`, tắt lệnh nguy hiểm). |
| `backend/Dockerfile` & `.dockerignore` | **(Đã có trong repo)** Multi-stage build `python:3.12-slim`, chạy user non-root `evride`, bật `--no-server-header`, `--proxy-headers` và `HEALTHCHECK`. |
| `docker/` *(mẫu triển khai VM)* | Các mẫu `compose.yaml` cho từng máy ảo (VM1 Edge, VM2 Backend + Redis, VM3 Database) được trình bày trực tiếp ở Mục 3 bên dưới để tạo trên từng VM. |
| `nginx/` *(mẫu triển khai VM1)* | Cấu hình Reverse Proxy (`default.conf.template`) cho bước khởi tạo HTTP-01 và bước chạy HTTPS chính thức (tạo tại `/opt/evride-edge/templates/` trên VM1). |
| `scripts/` *(mẫu vận hành)* | Script gia hạn chứng chỉ TLS (`renew-tls.sh`), systemd timer, script sao lưu/khôi phục PostgreSQL và các tác vụ dọn dẹp (`cleanup_auth`, `expire_reservations`, `cleanup_idempotency`). |

> **Nguyên tắc bảo mật:** Tuyệt đối không lưu khóa bí mật (`JWT_SECRET_KEY`, `REFRESH_REPLAY_KEYS`, mật khẩu DB) hoặc thư mục chứng chỉ `letsencrypt/` vào Git. Các giá trị nhạy cảm phải được nạp qua biến môi trường hoặc file `.env` có quyền `chmod 600` trực tiếp trên máy chủ.

---

## 2. Kiến trúc mạng, DNS và Tường lửa (Azure NSG)

> **Ghi chú triển khai thực tế:** Các mục 2–3 bên dưới trình bày cấu hình tham chiếu với tên miền tách `api.thuexedien.me` và thư mục `/opt/...`. Hệ thống thực tế đang vận hành theo mô hình **same-origin** (`https://thuexedien.me/api/v1`, không dùng subdomain `api.`), triển khai dưới thư mục `/home/azureuser/evride-*` kèm Redis trên VM2 (chi tiết tại Mục 5).

### 2.1. Sơ đồ kết nối 3 VM trên Azure

```text
Internet (HTTPS 443 / HTTP 80)
  ├── thuexedien.me
  ├── www.thuexedien.me  --(308 Redirect)--> https://thuexedien.me
  └── api.thuexedien.me
        │
        ▼
  [Azure VM1 - Edge / Frontend] (Public IPv4 tĩnh + VM1_PRIVATE_IP)
    - Nginx Docker (:80, :443), phục vụ React build tĩnh & Reverse Proxy
    - Certbot (Let's Encrypt HTTP-01)
        │
        │  HTTP nội bộ VNet (/api/v1/ -> VM2_PRIVATE_IP:8000)
        ▼
  [Azure VM2 - Backend API + Redis nội bộ] (Chỉ có VM2_PRIVATE_IP, không mở Public IP)
    - FastAPI / Uvicorn Docker (:8000, multi-worker, --no-server-header)
    - Redis 7 Docker (chỉ trong mạng nội bộ Docker Compose, không publish cổng 6379 ra host/VNet)
    - Cron/Timer chạy python -m app.cleanup_auth, expire_reservations, cleanup_idempotency
        │
        │  TCP 5432 nội bộ VNet (VM3_PRIVATE_IP:5432)
        ▼
  [Azure VM3 - Database & Storage] (Chỉ có VM3_PRIVATE_IP, không mở Public IP)
    - PostgreSQL 16 Docker (:5432) và dịch vụ lưu trữ file
```

- Các địa chỉ `VM1_PRIVATE_IP`, `VM2_PRIVATE_IP`, `VM3_PRIVATE_IP` phải được đặt **Static** tại phần Network Interface (NIC) trên Azure Portal (không dùng dải IP demo `192.168.56.x`).

### 2.2. Cấu hình DNS (Namecheap)

Tại bảng điều khiển DNS của tên miền `thuexedien.me`:

| Loại bản ghi | Host | Giá trị | Ghi chú |
| --- | --- | --- | --- |
| `A` | `@` | `<Public IPv4 của VM1>` | Trỏ `thuexedien.me` về VM1 |
| `A` | `api` | `<Public IPv4 của VM1>` | Trỏ `api.thuexedien.me` về VM1 |
| `CNAME` | `www` | `thuexedien.me` | Để Nginx trên VM1 chuyển hướng 308 về domain chính |

Kiểm tra trước khi chạy Certbot:
```bash
dig +short thuexedien.me A
dig +short api.thuexedien.me A
dig +short www.thuexedien.me
```

### 2.3. Cấu hình Azure NSG và Docker Firewall

Do Azure NSG mặc định có rule `AllowVNetInBound`, bạn phải tạo **rule Allow cho IP nguồn cụ thể trước**, và đặt **rule Deny cổng đó từ mọi nguồn khác ngay phía sau** (trước `AllowVNetInBound`):

| Máy | Rule Allow Inbound | Rule Deny Inbound (đặt trước AllowVNetInBound) |
| --- | --- | --- |
| **VM1** | TCP `80`, `443` từ `Internet`; TCP `22` từ IP quản trị / Bastion | TCP `22` từ mọi nguồn khác |
| **VM2** | TCP `8000` từ `VM1_PRIVATE_IP/32`; TCP `22` từ mạng quản trị và `VM1_PRIVATE_IP/32` *(nếu dùng CI/CD Runner trên VM1)* | TCP `8000` và `6379` từ `Any` (chặn VM3 và các máy khác trong VNet; Redis chỉ chạy nội bộ Docker trên VM2) |
| **VM3** | TCP `5432` từ `VM2_PRIVATE_IP/32`; cổng storage từ `VM2_PRIVATE_IP/32` | TCP `5432` và cổng storage từ `Any` (chặn VM1 gọi thẳng DB) |

> **Lưu ý Docker:** Docker tự thêm rule vào `iptables` và có thể đi vòng qua `ufw`. Vì vậy trong mọi file `compose.yaml` của VM2 và VM3, bắt buộc phải **bind rõ Private IP** vào cấu hình `ports` (ví dụ `"${VM2_PRIVATE_IP}:8000:8000"`).

---

## 3. Triển khai trên từng Máy ảo

> *(Với bố cục thư mục `/home/azureuser/evride-*`, dịch vụ `nginx` trên VM1, `api` + `redis` trên VM2 và `evride-db` trên VM3 của hạ tầng hiện tại, xem Mục 5.)*

### 3.1. Máy ảo VM3 — PostgreSQL 16 và Sao lưu

**1. Tạo file `compose.yaml` trên VM3:**
```yaml
services:
  postgres:
    image: postgres:16
    restart: unless-stopped
    environment:
      POSTGRES_PASSWORD: "${POSTGRES_ADMIN_PASSWORD:?set admin password}"
    ports:
      - "${VM3_PRIVATE_IP:?set VM3_PRIVATE_IP}:5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
volumes:
  pgdata:
```

**2. Khởi chạy và tạo tài khoản riêng cho ứng dụng (không dùng `postgres` superuser cho FastAPI):**
```bash
docker compose up -d postgres
docker compose exec postgres psql -U postgres
```
Trong giao diện `psql`:
```sql
CREATE ROLE evride_app LOGIN;
\password evride_app
CREATE DATABASE evride OWNER evride_app;
```

**3. Sao lưu (Backup) và Kiểm tra Khôi phục (Restore test):**
- Tạo bản sao lưu định kỳ:
  ```bash
  mkdir -p backups && chmod 700 backups
  umask 077
  docker compose exec -T postgres pg_dump -U postgres -Fc evride > "backups/evride-$(date -u +%Y%m%dT%H%M%SZ).dump"
  ```
- Kiểm tra khôi phục vào một database thử nghiệm riêng (tuyệt đối không chạy `database.sql` hay `docker compose down -v` vào DB đang chạy):
  ```bash
  docker compose exec postgres createdb -U postgres evride_restore_test
  docker compose exec -T postgres pg_restore -U postgres -d evride_restore_test --no-owner --exit-on-error < backups/BACKUP_FILE.dump
  ```

---

### 3.2. Máy ảo VM2 — FastAPI Backend, Redis nội bộ, Migration và Cleanup

**1. Đóng gói Docker production (`backend/Dockerfile`, `backend/.dockerignore`, `frontend/Dockerfile`, `frontend/.dockerignore`, `frontend/nginx.conf` đã có sẵn trong repo; CI/CD build và đẩy image backend lên GHCR):**

> **Lưu ý bảo mật nguồn FAQ & Header:**
> - `backend/app/services/faq.py` phục vụ nội dung từ `PUBLIC_POLICY_SOURCES` được định nghĩa sẵn trong mã nguồn backend và **không** đọc file đĩa từ `docs/` hay `README.md` ở runtime, nên `backend/Dockerfile` chỉ copy `app/`, `database/migrations/`, `alembic.ini`, `requirements.txt`; `backend/.dockerignore` loại `tests/`, `.env*` (trừ `.env.example`), `database/seeds/`, `database/backups/`, `uploads/`.
> - Image dùng multi-stage (`python:3.12-slim`), chạy bằng user không phải root (`evride`, UID `10001`), có `HEALTHCHECK` tới `/api/v1/health`, và khởi chạy Uvicorn với `--workers ${UVICORN_WORKERS} --proxy-headers --forwarded-allow-ips ${FORWARDED_ALLOW_IPS} --no-server-header --no-access-log` (không lộ header `server: uvicorn`).
> - `UVICORN_WORKERS` mặc định `1` trong image; chỉ tăng (ví dụ `2`) khi `REDIS_URL` đã trỏ tới Redis dùng chung để Rate Limiter đồng nhất giữa các worker.

**2. Chính sách Redis trên VM2 (mạng nội bộ Docker Compose):**
- **Vị trí & mạng:** Redis 7 (`redis:7-alpine`) chạy cùng `compose.yaml` với `api` trên VM2 và **không khai báo `ports:` ra host/VNet** (chỉ container `api` trong cùng mạng Docker truy cập `redis:6379`). Nếu chạy Redis trực tiếp trên host VM2 thay vì Docker, bắt buộc cấu hình `bind 127.0.0.1 ::1` và `protected-mode yes`.
- **Xác thực & giới hạn lệnh:** Bật `--requirepass "${REDIS_PASSWORD}"` và vô hiệu hóa lệnh nguy hiểm bằng `--rename-command FLUSHALL "" --rename-command FLUSHDB "" --rename-command CONFIG "" --rename-command DEBUG ""`.
- **Bộ nhớ & Persistence:** Đặt `--maxmemory 128mb --maxmemory-policy volatile-ttl` (các khóa rate limit đều có TTL ngắn nên sẽ bị dọn trước khi đụng trần mà không làm mất bitmap Bloom Filter ~1.14 MB). Tắt persistence (`--save "" --appendonly no`) vì dữ liệu rate limit là tạm thời và Bloom Filter được đồng bộ tự động từ PostgreSQL khi `api` khởi động (`lifespan`) hoặc qua lệnh `python -m app.sync_login_bloom`.
- **Hành vi khi Redis gián đoạn (theo code hiện tại):**
  - *Lúc khởi động `APP_ENV=production`:* **fail-fast** nếu thiếu `REDIS_URL` (trừ khi bật tường minh `ALLOW_IN_MEMORY_RATE_LIMIT=true` cho mô hình 1 worker).
  - *Trong lúc vận hành:* nếu Redis tạm mất kết nối, Bloom Filter **fail-open** về PostgreSQL (không chặn nhầm người dùng hợp lệ), còn `LoginGuard` và `EndpointRateLimiter` **tự động fallback sang `InMemoryRateLimiter`** (có trần `max_keys=10_000`) trong từng worker để duy trì lớp chống brute-force.

**3. Tạo file biến môi trường `backend.env` (`chmod 600 backend.env`) trên VM2:**
Sinh 3 khóa/mật khẩu độc lập cho `JWT_SECRET_KEY`, `REFRESH_REPLAY_KEYS` và `REDIS_PASSWORD`, sau đó cấu hình:
```dotenv
APP_NAME=EVRide
APP_ENV=production
JWT_SECRET_KEY=<chuỗi_ngẫu_nhiên_tối_thiểu_32_byte>
JWT_ISSUER=evride-api
JWT_AUDIENCE=evride-web
REFRESH_REPLAY_KEYS=<khóa_fernet_base64>
REFRESH_GRACE_SECONDS=15
AUTH_ORIGINS=https://thuexedien.me
ALLOWED_HOSTS=api.thuexedien.me
AUTH_COOKIE_SECURE=true
# Uvicorn trusts forwarded headers only from VM1 (configured in Compose).
# The app does not parse X-Forwarded-For or use TRUST_PROXY_HEADERS.
# Redis chạy cùng Docker Compose trên VM2 (mạng nội bộ, không mở port ra ngoài)
REDIS_URL=redis://:<REDIS_PASSWORD>@redis:6379/0
# Chỉ bật true nếu chạy 1 worker duy nhất và không triển khai Redis:
ALLOW_IN_MEMORY_RATE_LIMIT=false
DEMO_PAYMENTS_ENABLED=false
DEMO_GPS_ENABLED=false
DB_HOST=<VM3_PRIVATE_IP>
DB_PORT=5432
DB_NAME=evride
DB_USER=evride_app
DB_PASSWORD=<mật_khẩu_evride_app>
```

**4. Tạo file `compose.yaml` trên VM2 (dùng image từ GHCR khi chạy CI/CD, hoặc thay `image:` bằng `build: ./source/backend` nếu build thủ công; mẫu chạy local tại `deploy/docker/compose.backend.yaml`):**
```yaml
services:
  redis:
    image: redis:7-alpine
    restart: unless-stopped
    environment:
      REDIS_PASSWORD: "${REDIS_PASSWORD:?set REDIS_PASSWORD}"
    command:
      - redis-server
      - --requirepass
      - "${REDIS_PASSWORD:?set REDIS_PASSWORD}"
      - --maxmemory
      - "128mb"
      - --maxmemory-policy
      - "volatile-ttl"
      - --save
      - ""
      - --appendonly
      - "no"
      - --rename-command
      - "FLUSHALL"
      - ""
      - --rename-command
      - "FLUSHDB"
      - ""
      - --rename-command
      - "CONFIG"
      - ""
      - --rename-command
      - "DEBUG"
      - ""
    healthcheck:
      test: ["CMD-SHELL", "REDISCLI_AUTH=\"$$REDIS_PASSWORD\" redis-cli ping | grep -q PONG"]
      interval: 10s
      timeout: 3s
      retries: 5

  api:
    image: "${BACKEND_IMAGE:-ghcr.io/ronaldosiuu7/final_project-evride-backend:latest}"
    restart: unless-stopped
    depends_on:
      redis:
        condition: service_healthy
    env_file: ./backend.env
    environment:
      UVICORN_WORKERS: "${UVICORN_WORKERS:-2}"
      FORWARDED_ALLOW_IPS: "${VM1_PRIVATE_IP:?set VM1_PRIVATE_IP}"
    ports:
      - "${VM2_PRIVATE_IP:?set VM2_PRIVATE_IP}:8000:8000"
    volumes:
      - uploads_compat:/srv/evride/backend/uploads
volumes:
  uploads_compat:
```

**5. Pull (hoặc build), chạy Migration và khởi động Redis + API:**
```bash
docker compose pull api
docker compose up -d redis
docker compose run --rm api python -m alembic current
docker compose run --rm api python -m alembic upgrade head
docker compose up -d api
docker compose exec -T api python -m app.sync_login_bloom
```

**6. Thiết lập các tác vụ bảo trì định kỳ trên host VM2:**
Thêm vào crontab hoặc systemd timer trên host VM2:
```bash
# Mỗi phút: xóa replay_ciphertext đã qua grace (15s) và phiên kết thúc quá 30 ngày
* * * * * cd /opt/evride-backend && docker compose exec -T api python -m app.cleanup_auth >/dev/null 2>&1
# Mỗi phút: quét hết hạn lượt giữ xe RESERVED quá 30 phút
* * * * * cd /opt/evride-backend && docker compose exec -T api python -m app.expire_reservations >/dev/null 2>&1
# Mỗi ngày lúc 03:00: dọn bản ghi idempotency đã hết hạn TTL
0 3 * * * cd /opt/evride-backend && docker compose exec -T api python -m app.cleanup_idempotency >/dev/null 2>&1
```
Trong `APP_ENV=production`, backend bắt buộc có `ALLOWED_HOSTS` (không dùng `*`), cấm `DEMO_PAYMENTS_ENABLED=true` / `DEMO_GPS_ENABLED=true`, và bắt buộc có `REDIS_URL` (trừ khi bật `ALLOW_IN_MEMORY_RATE_LIMIT=true` cho mô hình 1 worker). Sau khi khởi động lại hoặc khôi phục Redis, chạy lại `docker compose exec -T api python -m app.sync_login_bloom`.

---

### 3.3. Máy ảo VM1 — Nginx Reverse Proxy, Frontend và HTTPS Let's Encrypt

Chuẩn bị thư mục `/opt/evride-edge` trên VM1 gồm: `compose.yaml`, `templates/`, `frontend-dist/` (chứa bản `npm run build` của React), `acme/` và `letsencrypt/`.

**1. Tạo file `/opt/evride-edge/compose.yaml`:**
```yaml
services:
  nginx:
    image: nginx:stable-alpine
    restart: unless-stopped
    environment:
      VM2_PRIVATE_IP: "${VM2_PRIVATE_IP:?set VM2_PRIVATE_IP}"
      NGINX_ENVSUBST_FILTER: "^VM2_PRIVATE_IP$"
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./templates:/etc/nginx/templates:ro
      - ./frontend-dist:/usr/share/nginx/html:ro
      - ./acme:/var/www/certbot:ro
      - ./letsencrypt:/etc/letsencrypt:ro
  certbot:
    image: certbot/certbot:latest
    profiles: [tools]
    volumes:
      - ./acme:/var/www/certbot
      - ./letsencrypt:/etc/letsencrypt
```

**2. Bước A — Bootstrap HTTP (Cổng 80) để lấy chứng chỉ Let's Encrypt:**
Tạo `templates/default.conf.template` tạm thời:
```nginx
server {
    listen 80;
    server_name thuexedien.me www.thuexedien.me api.thuexedien.me;
    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type text/plain;
    }
    location / { return 503; }
}
```
Khởi chạy Nginx và xin chứng chỉ cho cả 3 tên miền:
```bash
docker compose up -d nginx
docker compose run --rm certbot certonly --webroot -w /var/www/certbot \
  --cert-name thuexedien.me \
  -d thuexedien.me -d www.thuexedien.me -d api.thuexedien.me \
  --email YOUR_OPERATIONS_EMAIL --agree-tos --non-interactive
```

**3. Bước B — Bật cấu hình HTTPS chính thức:**
Sau khi có chứng chỉ trong `./letsencrypt/live/thuexedien.me/`, thay nội dung `templates/default.conf.template` bằng:
```nginx
log_format evride_safe '$remote_addr $request_method $uri $status $request_time';
access_log /var/log/nginx/access.log evride_safe;

server {
    listen 80 default_server;
    server_name _;
    return 444;
}

server {
    listen 80;
    server_name thuexedien.me www.thuexedien.me api.thuexedien.me;
    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type text/plain;
    }
    location / { return 308 https://$host$request_uri; }
}

server {
    listen 443 ssl;
    server_name www.thuexedien.me;
    ssl_certificate /etc/letsencrypt/live/thuexedien.me/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/thuexedien.me/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    return 308 https://thuexedien.me$request_uri;
}

server {
    listen 443 ssl;
    server_name thuexedien.me;
    server_tokens off;
    ssl_certificate /etc/letsencrypt/live/thuexedien.me/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/thuexedien.me/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    root /usr/share/nginx/html;
    location / { try_files $uri $uri/ /index.html; }
    location = /index.html {
        add_header Cache-Control "no-cache" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;
        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    }
}

server {
    listen 443 ssl;
    server_name api.thuexedien.me;
    ssl_certificate /etc/letsencrypt/live/thuexedien.me/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/thuexedien.me/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 12m;
    location /api/v1/ {
        proxy_pass http://${VM2_PRIVATE_IP}:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header Connection "";
        proxy_cache off;
        proxy_next_upstream off;
        proxy_connect_timeout 5s;
        proxy_read_timeout 30s;
        proxy_send_timeout 30s;
    }
    location / { return 404; }
}
```
Kiểm tra cú pháp và nạp lại container Nginx:
```bash
docker compose run --rm --no-deps nginx nginx -t
docker compose up -d --force-recreate nginx
```

**4. Bước C — Tự động gia hạn chứng chỉ TLS (`systemd timer`):**
- Tạo script `/opt/evride-edge/renew-tls.sh` (`chmod 700`):
  ```bash
  #!/usr/bin/env bash
  set -euo pipefail
  cd /opt/evride-edge
  docker compose run --rm certbot renew --quiet
  docker compose exec -T nginx nginx -t
  docker compose exec -T nginx nginx -s reload
  ```
- Tạo `/etc/systemd/system/evride-tls-renew.service` và `/etc/systemd/system/evride-tls-renew.timer` (chạy lúc `00:00` và `12:00` mỗi ngày), sau đó kích hoạt:
  ```bash
  sudo systemctl daemon-reload
  sudo systemctl enable --now evride-tls-renew.timer
  ```

---

## 4. Kiểm tra sau triển khai, Chuyển đổi (Cutover) và Rollback

### 4.1. Lệnh kiểm tra nhanh

```bash
curl -I https://thuexedien.me
curl -I https://www.thuexedien.me
curl -i https://api.thuexedien.me/api/v1/health
```

- `https://www.thuexedien.me` phải trả về `HTTP/2 308` chuyển hướng sang `https://thuexedien.me`.
- `https://api.thuexedien.me/api/v1/health` phải trả về `HTTP/2 200` với `{"status":"ok"}` kèm các header bảo mật (`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Content-Security-Policy`) và **không** lộ header `server: uvicorn`.
- `https://api.thuexedien.me/docs`, `/redoc` và `/openapi.json` phải trả `404` trong `APP_ENV=production`; request với `Host` ngoài `ALLOWED_HOSTS` phải trả `400`.
- Khi đăng nhập thử trên trình duyệt, response của `POST /api/v1/auth/login` phải có header `Set-Cookie: evr_rt_<sid>_0=...; Path=/api/v1/auth; HttpOnly; Secure; SameSite=lax` và `Cache-Control: no-store`.

**Checklist xác minh Redis & Multi-worker trên VM2 (3 bước):**
1. Kiểm tra kết nối Redis từ VM2:
   ```bash
   docker compose exec -T redis sh -c 'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli ping'
   # Kỳ vọng: PONG (và lệnh CONFIG GET / FLUSHALL bị từ chối)
   ```
2. Kiểm tra log khởi động `api` với `APP_ENV=production` và `UVICORN_WORKERS=2`:
   ```bash
   docker compose logs --tail=50 api
   # Kỳ vọng: KHÔNG có cảnh báo in-memory rate limit (ALLOW_IN_MEMORY_RATE_LIMIT)
   ```
3. Kiểm tra Rate Limiter dùng chung Redis trên cả 2 worker: gửi 6 request `POST /api/v1/auth/login` sai mật khẩu liên tiếp cho cùng tài khoản từ cùng IP $\rightarrow$ request thứ 6 trở đi phải trả về `HTTP 429 RATE_LIMITED` kèm header `Retry-After`, bất kể rơi vào worker nào.

### 4.2. Quy trình Cutover & Rollback an toàn

1. **Đồng bộ thời gian (NTP):** Đảm bảo cả 3 VM đều bật đồng bộ thời gian chuẩn UTC trước khi mở dịch vụ để không lệch thời hạn `expires_at` và `replay_until`.
2. **Cutover:** Sao lưu DB trên VM3 $\rightarrow$ Chạy `alembic upgrade head` trên VM2 $\rightarrow$ Khởi động lại container API trên VM2 và cập nhật bản build Frontend trên VM1. Các JWT cũ không có `sid` sẽ tự động bị từ chối và yêu cầu người dùng đăng nhập lại.
3. **Rollback:** Không chạy `alembic downgrade` làm xóa bảng `user_sessions` và `refresh_tokens`. Nếu cần quay lại phiên bản code trước đó, giữ nguyên 2 bảng mới trong DB; nếu quay về bản không kiểm tra bảng phiên thì phải đổi `JWT_SECRET_KEY` trong thời gian bảo trì để vô hiệu hóa toàn bộ token đang lưu hành.

---

## 5. Quy trình CI/CD với GitHub Actions cho 3 VM Azure

> **Cấu hình thực tế đang chạy trên 3 VM Azure:**
> - **Kiến trúc same-origin:** Frontend và API dùng chung tên miền `https://thuexedien.me` (`/api/v1` proxy nội bộ sang VM2, không dùng subdomain `api.thuexedien.me`, không cần CORS giữa các subdomain).
> - **Thư mục trên các VM:** `/home/azureuser/evride-edge` (VM1 — service `nginx`, `certbot`), `/home/azureuser/evride-backend` (VM2 — service `api`, `redis`), `/home/azureuser/evride-db` (VM3 — PostgreSQL `evride-postgres`).
> - **Crontab định kỳ:** VM1 tự động `certbot renew` và reload Nginx 2 lần/ngày; VM2 chạy `cleanup_auth`, `expire_reservations` (mỗi phút) và `cleanup_idempotency` (03:00 mỗi ngày).

Hệ thống sử dụng 2 workflow trong `.github/workflows/`:

1. **CI tự động ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)):**
   - Tự động chạy trên máy `ubuntu-latest` của GitHub mỗi khi `push` hoặc mở `Pull Request` vào `main` / `develop`.
   - Không phụ thuộc 3 VM Azure đang bật hay tắt (`Stop/Deallocate`).
   - Gồm 5 job:
     - `secret-scan`: Quét lộ mật khẩu/token/khóa bí mật bằng `gitleaks`.
     - `backend-test`: Chạy `pytest` cùng dịch vụ `postgres:16` (kiểm tra cả migration Alembic trên schema sạch).
     - `frontend-test-and-build`: Chạy `npm ci`, `npm test` và `vite build`.
     - `docker-build-check`: Build thử cả `backend/Dockerfile` và `frontend/Dockerfile` để đảm bảo đóng gói Docker không lỗi.
     - `dependency-audit`: Chạy `pip-audit` và `npm audit --omit=dev --audit-level=high`, xuất báo cáo vào Job Summary phục vụ minh chứng kiểm thử CVE.

2. **CD bán tự động ([`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml)):**
   - Kích hoạt khi đẩy **release tag** (`v*`, ví dụ `v0.1.0`, `v1.0.0`) hoặc bằng nút bấm trên web GitHub (`workflow_dispatch` — yêu cầu workflow đã nằm trên nhánh mặc định `main`).
   - Phù hợp thói quen **Stop VM để tiết kiệm**: chỉ chạy khi bạn đã Start 3 VM.
   - Các bước nặng (`pytest`, `npm run build`, `docker build` đẩy lên `ghcr.io`) chạy trên `ubuntu-latest`; bước deploy chạy qua **GitHub Self-Hosted Runner trên VM1** nên không cần mở SSH cổng `22` của VM1 ra Internet và giữ nguyên VM2/VM3 không có Public IP.

### 5.1. Thiết lập một lần (One-time Setup)

#### Bước 1: Tạo khóa SSH nội bộ từ VM1 sang VM2
Trên **VM1** (đăng nhập bằng user chạy runner, ví dụ `azureuser`):
```bash
ssh-keygen -t ed25519 -f ~/.ssh/evride_vm2_deploy -N ""
cat ~/.ssh/evride_vm2_deploy.pub
```
Copy nội dung public key vừa in ra, dán vào `~/.ssh/authorized_keys` trên **VM2** (của user `VM2_DEPLOY_USER`), sau đó trên **VM1** ghim host key của VM2 vào `known_hosts` và kiểm tra kết nối:
```bash
ssh-keyscan -H <VM2_PRIVATE_IP> >> ~/.ssh/known_hosts
chmod 600 ~/.ssh/evride_vm2_deploy ~/.ssh/known_hosts
ssh -i ~/.ssh/evride_vm2_deploy -o StrictHostKeyChecking=yes <VM2_DEPLOY_USER>@<VM2_PRIVATE_IP> "docker --version"
```
*(Đảm bảo Azure NSG của VM2 đã mở rule Inbound TCP `22` từ `VM1_PRIVATE_IP/32`).*

#### Bước 2: Quyền kéo image GHCR trên VM2
- Package `ghcr.io/ronaldosiuu7/final_project-evride-backend` được đặt ở chế độ **Public** (khớp với repository Public), nên **VM2** `docker compose pull api` trực tiếp không cần đăng nhập PAT.
- *(Tùy chọn)* Nếu sau này chuyển package sang **Private**, tạo GitHub Personal Access Token (classic) chỉ có quyền `read:packages` và đăng nhập một lần trên **VM2**:
  ```bash
  echo "<GITHUB_READ_PACKAGES_PAT>" | docker login ghcr.io -u <GITHUB_USERNAME> --password-stdin
  ```

#### Bước 3: Cài GitHub Self-Hosted Runner trên VM1 (chạy nền cùng systemd)
1. Trên GitHub repository: **Settings → Actions → Runners → New self-hosted runner** (chọn **Linux / x64**).
2. Thực hiện tải và giải nén vào `~/actions-runner` (`/home/azureuser/actions-runner`) trên **VM1**, khi chạy `./config.sh` thêm nhãn **`evride-vm1`**:
   ```bash
   ./config.sh --url https://github.com/ronaldosiuu7/final_project-EVRide --token <RUNNER_TOKEN> --name evride-vm1 --labels evride-vm1
   ```
3. Cài thành service hệ thống để mỗi lần Start lại VM1 runner tự động online:
   ```bash
   sudo ./svc.sh install azureuser
   sudo ./svc.sh start
   sudo ./svc.sh status
   ```
4. Đảm bảo user chạy runner trên VM1 thuộc nhóm `docker` (`sudo usermod -aG docker $USER`) và có quyền ghi vào `/home/azureuser/evride-edge/frontend-dist`.

#### Bước 4: Khai báo Variables & Environment trên GitHub
Trên GitHub repository:
1. Vào **Settings → Environments**, tạo environment tên **`production`** và bật *Required reviewers* (`ronaldosiuu7`) để duyệt thủ công trước khi đẩy lên VM thật.
2. Vào **Settings → Secrets and variables → Actions → Variables**, thêm các biến sau:

| Biến | Giá trị thực tế | Ghi chú |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `/api/v1` | URL API same-origin gắn vào bản build React |
| `VM2_PRIVATE_IP` | `172.16.0.5` | Private IP tĩnh của VM2 trong Azure VNet |
| `VM2_DEPLOY_USER` | `azureuser` | User SSH trên VM2 |
| `VM1_EDGE_DIR` | `/home/azureuser/evride-edge` | Thư mục Nginx & frontend trên VM1 |
| `VM2_BACKEND_DIR` | `/home/azureuser/evride-backend` | Thư mục Compose (`api` + `redis`) trên VM2 |

#### Bước 5: Crontab vận hành định kỳ trên VM1 và VM2
- **Trên VM1** (`crontab -e`): tự động gia hạn chứng chỉ Let's Encrypt và reload Nginx 2 lần/ngày:
  ```cron
  17 3,15 * * * cd /home/azureuser/evride-edge && docker compose run --rm certbot renew --quiet --webroot -w /var/www/certbot && docker compose exec -T nginx nginx -s reload >/dev/null 2>&1
  ```
- **Trên VM2** (`crontab -e`): chạy 3 tác vụ bảo trì định kỳ cho service `api`:
  ```cron
  * * * * * cd /home/azureuser/evride-backend && docker compose exec -T api python -m app.cleanup_auth >/dev/null 2>&1
  * * * * * cd /home/azureuser/evride-backend && docker compose exec -T api python -m app.expire_reservations >/dev/null 2>&1
  0 3 * * * cd /home/azureuser/evride-backend && docker compose exec -T api python -m app.cleanup_idempotency >/dev/null 2>&1
  ```

### 5.2. Quy trình Deploy & Phát hành hằng ngày

1. **Khi code hàng ngày (có thể tắt 3 VM):** Push nhánh / mở PR → `CI - Test, Build & Security` tự chạy và báo xanh/đỏ ngay trên Pull Request.
2. **Khi muốn cập nhật lên Azure (sau khi Start VM3 → VM2 → VM1):**
   - **Phát hành theo Release Tag (từ nhánh `develop` hoặc `main`):**
     ```bash
     git tag vX.Y.Z <commit_hoặc_origin/develop>
     git push origin vX.Y.Z
     ```
     Workflow sẽ tự chạy test, build & đẩy image lên GHCR, sau đó tạm dừng chờ bạn bấm **Review deployments → Approve** trên GitHub Actions rồi mới đồng bộ frontend lên VM1, pull image trên VM2 (`api` + `redis`), đồng bộ Bloom filter và chạy smoke test.
   - *(Khi workflow đã có trên nhánh mặc định `main`)* Có thể kích hoạt thủ công bằng nút **Actions → Deploy EVRide (Azure 3 VMs) → Run workflow** (`target`: `all` / `frontend` / `backend`; chỉ tick `run_migrations` sau khi đã backup DB trên VM3).
3. **Minh chứng chấm điểm:** Lưu ảnh/link các lần chạy xanh của `CI - Test, Build & Security` (kèm Job Summary CVE audit) và `Deploy EVRide (Azure 3 VMs)` (kèm smoke test & tag release).
