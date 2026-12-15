# EVRide Frontend

Giao diện người dùng của hệ thống cho thuê xe máy điện theo trạm **EVRide**, được xây dựng bằng React và Vite.

## 1. Công nghệ sử dụng

- **React 18** & **React Router v6**
- **Vite 5**: Máy chủ phát triển và đóng gói sản phẩm
- **Node.js built-in test runner** (`node --test`) và **Vitest** (`vitest run`) cho kiểm thử unit & contract frontend

## 2. Yêu cầu trước khi chạy

- [Node.js](https://nodejs.org/) LTS (khuyến nghị Node 20+ / 24+) và `npm`
- Backend FastAPI chạy tại `http://localhost:8000` (cấu hình trong `frontend/.env` dựa theo `.env.example`: `VITE_API_BASE_URL=http://localhost:8000/api/v1`)

> **Lưu ý trên Windows PowerShell:** Nếu gặp lỗi `npm.ps1 cannot be loaded because running scripts is disabled`, hãy dùng `npm.cmd` thay cho `npm` (ví dụ `npm.cmd ci`, `npm.cmd run dev`, `npm.cmd test`, `npm.cmd run build`).

## 3. Cài đặt, chạy thử và kiểm thử

```bash
cd frontend
cp .env.example .env
npm.cmd ci
npm.cmd test        # chạy cả node --test tests/*.test.mjs và vitest run
npm.cmd run test:unit
npm.cmd run lint
npm.cmd run build
npm.cmd run dev
```

Mở **http://localhost:5173/** cho khách hàng; **http://localhost:5173/admin** cho vận hành (tài khoản demo vận hành trên backend: `staff@example.com` / `manager@example.com`).

### 3.1. Header bảo mật HTTP khi triển khai bản tĩnh trên Nginx

- Trong phát triển/xem thử cục bộ (`vite` / `vite preview`), `vite.config.js` đã tự động gửi HTTP response header `X-Content-Type-Options: nosniff` và `Referrer-Policy: strict-origin-when-cross-origin` (giữ lại origin `Referer` hợp lệ cho máy chủ tile OpenStreetMap nhưng ẩn toàn bộ đường dẫn và query).
- Trình duyệt **không** áp dụng `X-Content-Type-Options` nếu chỉ đặt trong thẻ `<meta http-equiv>`. Khi phục vụ bản build `dist/` bằng Nginx trên máy chủ triển khai (VM1), cần khai báo HTTP header ở **cả block `server` (cho tài nguyên tĩnh JS/CSS/ảnh) và bên trong `location = /index.html`** (vì trong Nginx, `add_header` ở `location` con sẽ ghi đè `add_header` của block cha):

```nginx
server {
    listen 443 ssl;
    server_name thuexedien.me;
    # ... cấu hình chứng chỉ TLS ...

    root /usr/share/nginx/html;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location = /index.html {
        add_header Cache-Control "no-cache" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    }
}
```

Kiểm tra nhanh trên môi trường triển khai (cả trang HTML lẫn gói JS tĩnh phải có `x-content-type-options: nosniff`):
```bash
curl -sI https://thuexedien.me/ | grep -iE "x-content-type-options|referrer-policy|cache-control"
curl -sI https://thuexedien.me/assets/<ten-chunk>.js | grep -iE "x-content-type-options|referrer-policy"
```

---

## 4. Ma trận đường dẫn & phân quyền khu vực vận hành (#16)

Hệ thống chỉ dùng 3 vai trò theo API: `CUSTOMER`, `STAFF`, `MANAGER` (không có role `ADMIN`; `/admin/*` chỉ là tiền tố URL khu vực vận hành).

| Đường dẫn | Màn hình | Quyền tối thiểu | Trạng thái API |
|---|---|---|---|
| `/admin` | Tổng quan vận hành | `STAFF`, `MANAGER` | API thật (`/analytics/financial-summary`, `/admin/stations`, `/vehicles`, `/support-tickets`, `/rental-check-ins`, `/wallet-topup-requests`) |
| `/admin/reports` | Báo cáo doanh thu & tổng hợp tài chính | `STAFF`, `MANAGER` | API thật (`/analytics/revenue`, `/analytics/financial-summary`, `/analytics/revenue-details`) |
| `/admin/reports/operations` | Phân tích mở rộng (Tổng quan, Q3 Heatmap, Q8 Chờ, Q5 Top tuyến, Q6 Khách lâu không đi) | `STAFF`, `MANAGER` | Interface + Fixture chuẩn contract (Backend chưa triển khai) |
| `/admin/vehicles` | Danh sách, tìm/lọc, tạo/sửa xe máy điện, cập nhật pin, điều chuyển, đổi trạng thái | `STAFF`, `MANAGER` *(tạo/sửa/mở lại từ MAINTENANCE chỉ `MANAGER`)* | API thật (`/vehicles/*`) |
| `/admin/vehicles/:vehicleId` | Chi tiết xe, lịch sử giá (chỉ đọc), lịch sử điều chuyển | `STAFF`, `MANAGER` | API thật (`/vehicles/{id}`, `/move-history`, `/prices`) |
| `/admin/stations` | Danh sách trạm (gồm `INACTIVE`), tạo/sửa trạm | `STAFF`, `MANAGER` *(tạo/sửa chỉ `MANAGER`)* | API thật (`/admin/stations`, `/stations`) |
| `/admin/prices` | Bảng giá theo xe & áp dụng phiên bản giá/cọc mới | `STAFF`, `MANAGER` *(tạo giá mới chỉ `MANAGER`)* | API thật (`/prices`) |
| `/admin/rentals` | Danh sách lượt giữ & chuyến thuê | `STAFF`, `MANAGER` | API thật (`/rentals`) |
| `/admin/rentals/:rentalId` | Chi tiết chuyến: pickup, hủy vận hành, initiate-return, return-quote 10p & settle, handovers, invoice, transactions, GPS mô phỏng, review | `STAFF`, `MANAGER` | API thật (`/rentals/{id}/*`) |
| `/admin/check-ins` | Danh sách kiểm tra sau 24 giờ từ pickup (`CONTINUE_RENTAL` / `NO_ANSWER` / `ESCALATE`) | `STAFF`, `MANAGER` | API thật (`/rental-check-ins/*`) |
| `/admin/tickets` | Danh sách & tạo ticket hỗ trợ | `STAFF`, `MANAGER` | API thật (`/support-tickets`, `/rentals/{id}/support-tickets`) |
| `/admin/tickets/:ticketId` | Xử lý ticket tuần tự + upload/gắn/tải ảnh bằng chứng | `STAFF`, `MANAGER` | API thật (`/support-tickets/{id}`, `/files/upload`, `/files/{id}/attachments`, `/files/{id}/download`) |
| `/admin/maintenance` | Phiếu bảo trì xe thường & xe sự cố (`incident_id`) | `STAFF`, `MANAGER` | API thật (`/maintenance-orders/*`) |
| `/admin/incidents` | Danh sách & tiếp nhận nghi mất/sự cố | `STAFF`, `MANAGER` | API thật (`/rental-incidents`, `/rentals/{id}/incident/intake`) |
| `/admin/incidents/:incidentId` | Chi tiết sự cố: bằng chứng, xác minh, thu hồi, về trạm, bảo trì, giải phóng xe, quyết toán thuê, bồi thường ngoài hệ thống, hoàn cọc, đóng hồ sơ, audit log | `STAFF`, `MANAGER` *(verify, release-vehicle, settle-rent, compensation, refund, close chỉ `MANAGER`)* | API thật (`/rental-incidents/{id}/*`) |
| `/admin/users` | Danh sách tài khoản, tạo `STAFF`/`MANAGER`, cập nhật/khóa tài khoản | `STAFF`, `MANAGER` *(tạo/sửa chỉ `MANAGER`)* | API thật (`/users/*`) |
| `/admin/users/:userId` | Chi tiết tài khoản, quản lý trạng thái ví & lịch sử bút toán ví khách hàng | `STAFF`, `MANAGER` *(xem ví, lịch sử bút toán & đổi trạng thái ví chỉ `MANAGER`)* | API thật (`/users/{id}`, `/users/{id}/wallet`, `/users/{id}/wallet/transactions`, `/wallets/{id}/status`) |
| `/admin/topups` | Duyệt / từ chối yêu cầu nạp tiền ví mô phỏng của khách hàng | `STAFF`, `MANAGER` | API thật (`/wallet-topup-requests`, `/wallet-topup-requests/{id}`, `/approve`, `/reject`) |
| `/admin/documents` | Tra cứu dữ liệu nhạy cảm theo ID giấy tờ & duyệt/từ chối eKYC | `STAFF`, `MANAGER` | API thật (`/user-documents/{id}/sensitive`, `/verification`) |
| `/admin/promotions` | Tạo mã khuyến mãi & bật/tắt `ACTIVE ↔ DISABLED` | **`MANAGER` only** | API thật (`/promotions/*`) |

---

## 5. Bàn giao Bộ UI dùng chung & Tích hợp với #15

### 5.1. Bộ component UI dùng chung (`src/components/ui/` & `src/utils/`)
#15 (giao diện khách hàng) có thể import trực tiếp từ `src/components/ui/index.js`:
- `Button` (`variant`: `primary | secondary | danger | ghost`, `size`: `sm | md`, `loading`)
- `TextField`, `SelectField`, `TextareaField` (tự sinh `htmlFor`, `aria-invalid`, `aria-describedby`, nhãn bắt buộc và lỗi inline)
- `StatusBadge` (kết hợp `src/utils/statusConfig.js`, hiển thị chấm màu + nhãn tiếng Việt)
- `LoadingState`, `EmptyState`, `ErrorState` (hiển thị thông báo theo `error.code` qua `src/utils/errorMessages.js`)
- `Pagination`, `FilterBar`, `DateRangeFilter`, `DataTable`, `Modal`, `ConfirmDialog`, `ToastProvider` (`useToast`), `Tabs`, `PrivateImage`
- Tiện ích: `src/utils/format.js` (`formatVnd`, `formatDateTimeVN`, `formatDateVN`, `formatDurationSeconds`, `toIsoWithVietnamOffset`, `generateIdempotencyKey`), `src/utils/validation.js`, `src/hooks/useApiQuery.js`, `src/hooks/useIdempotentMutation.js`.

### 5.2. Hướng dẫn tích hợp Nền tảng Auth, API Client & Upload dùng chung (#15 ↔ #16)
Nền tảng xác thực Rolling Session, API client và upload/download của #15 đã được ghép trực tiếp vào 3 adapter trong `src/integrations/`, nên toàn bộ 18 màn hình vận hành `/admin/*` của #16 hoạt động ngay không cần sửa lại:

1. **Gọi API (`src/integrations/apiClient.js`):**
   - Dùng `apiRequest(path, { method, query, body, idempotencyKey, responseType, timeoutMs, signal })`.
   - `AuthProvider` đã tự động cấu hình `getAccessToken`, `onTokenExpired` (chỉ refresh & retry tối đa 1 lần khi gặp `401 TOKEN_EXPIRED`, giữ nguyên `Idempotency-Key`) và `onAuthInvalid` (xóa phiên ngay khi `SESSION_REVOKED`, `REFRESH_REUSED`, `ACCOUNT_DISABLED`...).
   - Với các thao tác ghi có đánh dấu `I` (như duyệt/từ chối nạp tiền ở PR #40), dùng hook `useIdempotentMutation` để giữ nguyên key khi retry lỗi mạng/timeout và tự xoay key mới khi đổi nội dung hoặc sau khi hoàn tất.
2. **Xác thực, Phân quyền & Phối hợp liên tab (`src/integrations/authBridge.jsx` & `authSession.js`):**
   - `<AuthProvider>` khởi chạy `bootstrap()` khôi phục phiên sau khi F5/reload, đồng bộ giữa các tab bằng Web Locks (`evride-auth`) + `BroadcastChannel('evride-auth')`, chỉ giữ `access_token` trong RAM và chỉ lưu `{ session_id, epoch, logging_out }` trong `localStorage`.
   - Dùng `useAuth()` để đọc `{ user, isAuthenticated, isBootstrapping, login, register, logout, changePassword, updateSessionUser, hasRole }`.
   - Dùng `<RequireRole allowedRoles={['STAFF', 'MANAGER']}>` hoặc `<RequireRole allowedRoles={['MANAGER']}>` để bảo vệ route: tự chuyển hướng khách chưa đăng nhập sang `/login` (kèm `state.from` để quay lại đúng trang `/admin/*` sau đăng nhập) và hiển thị trang `403` cho tài khoản sai vai trò.
   - Nếu module của #16 có bộ nhớ đệm dữ liệu nội bộ trong RAM, đăng ký hàm xóa qua `registerPrivateCacheCleaner(clearFn)` từ `src/integrations/authSession.js` (đã đăng ký sẵn cho `invalidateActiveEmployeesCache` trong `accountsApi.js`).
3. **Upload & Tải tệp bảo mật (`src/integrations/fileBridge.js`):**
   - Dùng `uploadEvidenceFile(file, { signal })` và `downloadPrivateFileBlob(fileIdOrPath, { signal })` (hoặc `<PrivateImage />`) — đã đi qua pipeline silent refresh của `apiClient`.

---

## 6. Danh sách API Backend còn thiếu / ngoài phạm vi V1

1. **Danh sách giấy tờ chờ duyệt (`GET /user-documents`)** và **Thu hồi giấy tờ đã duyệt (`POST /user-documents/{id}/revoke`)**: chưa triển khai ở backend — màn hình `/admin/documents` đang tra cứu trực tiếp theo `document_id` và ghi rõ giới hạn này.
2. **5 API báo cáo mở rộng** (`/analytics/overview`, `/analytics/peak-hours`, `/analytics/top-routes`, `/analytics/idle-time`, `/analytics/inactive-customers`): backend chưa triển khai (mới có 3 API doanh thu/tài chính); màn hình `/admin/reports/operations` thông báo trung thực trạng thái chưa kết nối dữ liệu trực tiếp và giữ nguyên service interface + fixture chuẩn contract cho unit test.
3. **Object storage presigned URL** (`/files/upload-intents`, `/files/{id}/complete`) và đính kèm ảnh qua API cho owner ngoài ticket/eKYC: chưa triển khai ở backend V1; hệ thống dùng `POST /files/upload` và `GET /files/{id}/download` cục bộ.

---

## 7. Danh sách kiểm thử E2E với Backend thật & Dữ liệu demo

1. **Phân quyền & Phiên đăng nhập:**
   - Đăng nhập bằng tài khoản `CUSTOMER` → bị chặn truy cập khu vực `/admin` (`403`).
   - Đăng nhập `STAFF` → bị chặn truy cập `/admin/promotions`, không thấy nút `MANAGER` (tạo/sửa xe/trạm, tạo giá, tạo/khóa user, duyệt ví, verify/release/settle/close sự cố); gọi trực tiếp API nhận `403`.
   - `MANAGER` khóa tài khoản nhân viên đang mở → phiên bị thu hồi (`ACCOUNT_DISABLED`).
2. **Xe, Trạm, Giá & Điều chuyển:**
   - Sửa giảm `capacity` nhỏ hơn `occupied_spaces` → hiển thị lỗi trạm đầy; ngừng trạm còn xe → báo `STATION_NOT_EMPTY`.
   - Điều chuyển xe sang trạm đầy → báo `STATION_FULL`; đổi trạng thái `MAINTENANCE ↔ AVAILABLE` có bắt buộc `note`.
   - Áp dụng giá mới (`POST /prices`) → kiểm tra lịch sử chỉ đọc tăng version, snapshot của rental đã giữ không đổi.
3. **Luồng Nhận – Trả – Quyết toán – Kiểm tra 24h:**
   - Pickup thành công trừ cọc ví, hủy vận hành miễn hạn mức 3 lần/ngày.
   - `initiate-return` đưa xe và chuyến về `RETURN_PENDING`; thử quyết toán với ví thiếu tiền (`INSUFFICIENT_BALANCE`) hoặc ví bị khóa (`WALLET_UNAVAILABLE`) → kiểm tra `RETURN_PENDING` vẫn giữ nguyên, nạp tiền/mở ví và retry dùng cùng `Idempotency-Key` không tạo thanh toán trùng; thử quote hết hạn 10 phút (`STALE_QUOTE`) → tạo báo giá mới và quyết toán.
   - Kiểm tra 24 giờ (`/admin/check-ins`): ghi `CONTINUE_RENTAL`, `NO_ANSWER` (có `next_check_at`) và `ESCALATE` sang hồ sơ sự cố.
4. **Ticket, Bảo trì & Sự cố:**
   - Ticket: chuyển trạng thái tuần tự, upload và tải lại ảnh bằng chứng (`PrivateImage`).
   - Bảo trì: tạo phiếu mở chặn thuê xe; hoàn tất phiếu không tự đặt xe `AVAILABLE`.
   - Sự cố: thử `FALSE_ALARM`, `LOSS_THEFT`, `ABANDONMENT`; thử thu hồi + về trạm + bảo trì `COMPLETED` + giải phóng xe khi khách cũ chưa quyết toán; thử quyết toán thuê, hoàn cọc dư, ghi bồi thường ngoài hệ thống (`0.00 + NOT_REQUIRED` và số dương + chứng từ), kiểm tra checklist đủ 3 điều kiện mới cho đóng hồ sơ (`CLOSED_INCIDENT`); thử thu hồi sau `CLOSED_INCIDENT` trên hồ sơ cũ.
5. **Duyệt nạp tiền ví & Lịch sử bút toán ví:**
   - Khách gửi yêu cầu nạp tiền mô phỏng (`PENDING`) → `STAFF`/`MANAGER` mở `/admin/topups`, duyệt (`POST /wallet-topup-requests/{id}/approve` kèm `Idempotency-Key`) hoặc từ chối kèm lý do (`POST /wallet-topup-requests/{id}/reject`) → kiểm tra xử lý trùng `409 INVALID_STATE_TRANSITION` tự tải lại danh sách và `MANAGER` đối chiếu bút toán `TOPUP` tại `/admin/users/:userId`.
6. **Báo cáo Doanh thu & Tài chính:**
   - Đối chiếu số liệu `GET /analytics/financial-summary`, `GET /analytics/revenue`, `GET /analytics/revenue-details` theo khoảng ngày, kiểm tra lỗi ngày đảo ngược (`INVALID_DATE_RANGE`), xử lý tổng bằng 0 và bảng số liệu đi kèm biểu đồ.

---

## 8. Yêu cầu bàn giao tích hợp xác thực (Rolling Session & Refresh Token Rotation)

> **Lưu ý:** Backend đã triển khai cơ chế Rolling Session & Refresh Token Rotation; phần tích hợp chi tiết (#15 phụ trách triển khai lõi) gồm:

1. **Lưu trữ Token:**
   - `access_token` chỉ được lưu trong bộ nhớ (React state / module memory), tuyệt đối không lưu vào `localStorage`/`sessionStorage`/cookie.
   - `refresh_token` nằm hoàn toàn trong cookie `HttpOnly` (`evr_rt_<session_uuid_hex>_<generation>`, `Path=/api/v1/auth`) do trình duyệt tự quản lý.
   - `localStorage` chỉ được lưu `session_id` (UUID), `epoch` ngẫu nhiên và cờ trạng thái đang logout (không lưu thông tin bí mật).
2. **Header & Request bắt buộc:**
   - Khi gọi `/api/v1/auth/login`, `/api/v1/auth/refresh`, `/api/v1/auth/logout` và `/api/v1/users/me/change-password`: luôn dùng `credentials: 'include'`, `Content-Type: application/json` và gửi kèm header `X-EVRide-CSRF: 1`.
   - Khi gọi `/api/v1/auth/refresh` và `/api/v1/auth/logout`: gửi thêm header `X-Session-ID: <session_id>` và body JSON rỗng `{}`.
   - Khi đổi mật khẩu thành công (`POST /api/v1/users/me/change-password`), tiếp tục gọi `POST /api/v1/auth/logout` với `X-Session-ID` hiện tại để xóa cookie ở đường dẫn `/api/v1/auth`, sau đó chuyển về màn hình đăng nhập.
3. **Phối hợp liên tab (Cross-tab Coordination):**
   - Sử dụng **Web Locks API** (`navigator.locks.request('evride-auth', ...)`) kết hợp **BroadcastChannel** cho mọi thao tác login/refresh/logout/đổi mật khẩu để các tab cùng chia sẻ một phiên, không gọi refresh trùng lặp và chỉ cập nhật bộ nhớ nếu `session_id`/`epoch` khớp và `generation` không thấp hơn bản đang giữ.
   - Chỉ tự động gọi `/api/v1/auth/refresh` và thử lại request gốc tối đa 1 lần khi protected API trả về `401 TOKEN_EXPIRED`. Với các mã `UNAUTHENTICATED`, `SESSION_INVALID`, `SESSION_EXPIRED`, `SESSION_REVOKED`, `REFRESH_INVALID`, `REFRESH_EXPIRED`, `REFRESH_REUSED` hoặc `403 ACCOUNT_DISABLED`, xóa trạng thái đăng nhập ngay và không lặp refresh.
   - Chi tiết bảng mã lỗi và kịch bản kiểm thử trình duyệt xem tại mục 6 trong `docs/api-contract.md`.

---

## 9. Landing page khách hàng (Issue #15)

- `/` là landing page công khai, truy cập trực tiếp (không redirect sang `/login`). Các route `/admin/*` giữ nguyên cho Issue #16.
- Các section: Navbar + auth modal trong trang (tìm trạm nhanh nằm ở Navbar, gửi qua event `evride:station-search` tới `StationsExplorer`), Hero toàn màn hình (`hero-pixel-station.png`, fallback `hero-evride.jpg`), trạm xe (`#stations`), dòng xe (`#vehicles`, auth gate khi bấm `Chọn xe`), 3 bước sử dụng (`#how`), bảng giá (`#pricing`), ưu đãi (`#offers`), FAQ (`#faq`) và closing footer hợp nhất: CTA "Tìm trạm xe" → `/map` cùng footer 4 cột trên một nền halftone đất liền dùng chung (`.landing-closing-shell`, `LandingClosingFooter`).
- API public (`/stations`, `/vehicles`, `/faq`) được gọi khi tải trang. `/promotions` chỉ gọi sau khi đã đăng nhập; `/prices`, `/rentals`, `/admin/*`, `/analytics/*`, `/chatbot/messages` không được gọi từ landing page.
- `Chọn xe` chỉ mở auth modal kèm ngữ cảnh — landing page không gọi `POST /rentals`. Luồng giữ xe/thuê xe nằm ngoài phạm vi landing page.
- Thiết kế: `design-system/evride/MASTER.md` và `design-system/evride/pages/landing.md` (gốc do `ui-ux-pro-max` sinh, đã cập nhật 11/12/2026 theo implementation hiện tại). Token runtime nằm ở `frontend/src/styles/evride-tokens.css` (palette forest/lime `#0D3524`/`#C5F063`, font Plus Jakarta Sans + Inter), scope theo surface, không đặt trên `:root`.

## 10. Route khách hàng & bản đồ (Issue #15, đủ 6 pha)

| Route | Mô tả |
|---|---|
| `/` | Landing page công khai |
| `/map` | Bản đồ trạm công khai (Leaflet, tìm trạm + địa điểm Nominatim) |
| `/403`, `*` | Trang từ chối / không tìm thấy |
| `/app` | Tổng quan khách hàng (thẻ chuyến đang hoạt động) |
| `/app/map` | Bản đồ trạm trong cổng khách hàng |
| `/app/rentals` | Giữ xe 30p, theo dõi chuyến, GPS demo, trả xe & hóa đơn |
| `/app/wallet` | Ví, nạp tiền demo, lịch sử giao dịch |
| `/app/history` | Lịch sử thuê, hóa đơn, đánh giá (`?rentalId=` mở đúng chuyến) |
| `/app/profile` | Hồ sơ, giấy tờ KYC, đổi mật khẩu |
| `/app/support` | Chatbot FAQ, ticket, báo cáo sự cố |

- Bản đồ dùng `leaflet` trực tiếp (`useRef`/`useEffect`), tile OpenStreetMap; tìm địa điểm qua `https://nominatim.openstreetmap.org/search` (debounce 400ms, abort khi đổi từ khóa/rời trang). Lỗi Nominatim được bỏ qua âm thầm, vẫn giữ kết quả trạm cục bộ.
- `/admin/*` nằm ngoài `AuthProvider`, không gọi `auth/refresh`; CSS map/landing/customer scope trong `.ev-map`/`.ev-explorer`, `.landing`, `.customer-app`, `.overlay` (token định nghĩa tại `evride-tokens.css` theo các surface này), không đưa biến ra `:root`.
- Biến môi trường: `VITE_API_BASE_URL` (xem `.env.example`). Backend cần `AUTH_ORIGINS` chứa origin FE, `DEMO_PAYMENTS_ENABLED=true` để nạp demo, `DEMO_GPS_ENABLED=true` + `APP_ENV=development|test|demo` để ghi GPS (chỉ STAFF/MANAGER).
- Quyền nghiệp vụ: CUSTOMER giữ/hủy xe, báo giá, xem hóa đơn, gửi ticket, chat FAQ, đánh giá; pickup/return/GPS write chỉ STAFF/MANAGER theo hợp đồng backend.

**EVRide Frontend** — Giao diện web cho thuê xe máy điện theo trạm.


## Review nhiệm vụ 9 — 25/11/2026

Chưa đóng issue #15. [Ma trận nghiệm thu và checklist tự test demo](docs/issue-15-review.md) là trạng thái review hiện tại; các ghi chú hoàn thành trước đó chỉ mô tả code đã triển khai.

- `npm test`: 49/49 pass, gồm test component bằng React Test Renderer và mock API; không thay thế test backend thật.
- `npm run build`: chạy lại sau review (xem kết quả trong báo cáo review).
- PR backend #40 đã merge vào develop (`b52ef8f`); backend local của nhánh FE còn ở nền cũ. Chạy backend đã cập nhật develop và migration `d7e4b2c9a105` trên DB demo trước khi thử nạp tiền. Không chạy endpoint cộng tiền ngay cũ.
- Dùng cùng hostname `localhost` cho frontend/backend khi thử auth cookie; backend phải cho phép Origin `http://localhost:5173`. Không ghi đè `.env` đã có; chỉ sao chép `.env.example` nếu chưa cấu hình.
- [API map](docs/issue-15-api-map.md), [tiến độ](docs/issue-15-progress.md), [interface/handoff #16](docs/issue-15-review.md#ban-giao-16).
- Bộ test JSX dùng `react-test-renderer` cùng phiên bản React và `esbuild`; chỉ là devDependencies. npm báo 4 advisory (3 moderate, 1 high) trong dependency tree hiện tại; chưa nâng major toolchain trong review này.
