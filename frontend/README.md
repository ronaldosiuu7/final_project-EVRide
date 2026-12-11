# EVRide Frontend

Giao diện người dùng của hệ thống cho thuê ô tô điện theo trạm **EVRide**, được xây dựng bằng React và Vite.

## 1. Công nghệ sử dụng

- **React:** Xây dựng giao diện người dùng.
- **Vite:** Khởi chạy máy chủ phát triển và đóng gói ứng dụng.
- **npm:** Quản lý và cài đặt các thư viện cần thiết.

## 2. Yêu cầu trước khi chạy

Đảm bảo máy tính đã cài đặt:

- [Node.js](https://nodejs.org/) (nên sử dụng phiên bản LTS).
- npm (được cài đặt kèm theo Node.js).
- Git (nếu dự án được tải về từ Git repository).

Kiểm tra phiên bản bằng lệnh:

```bash
node -v
npm -v
```

## 3. Hướng dẫn chạy giao diện trên Localhost

### Bước 1: Mở Terminal

Di chuyển vào thư mục `frontend` từ thư mục gốc của dự án:

```bash
cd frontend
```

### Bước 2: Cài đặt thư viện

Chạy lệnh sau để cài đặt các thư viện được khai báo trong dự án:

```bash
npm install
```

### Bước 3: Khởi chạy ứng dụng

Chạy máy chủ phát triển bằng lệnh:

```bash
npm run dev
```

Sau khi khởi chạy thành công, mở trình duyệt và truy cập:

**http://localhost:5173**

Nếu Terminal hiển thị một địa chỉ khác, hãy sử dụng địa chỉ được Vite cung cấp.

## 4. Các trang chức năng

Sau khi ứng dụng khởi chạy, có thể truy cập các trang quản trị sau:

| Chức năng | Đường dẫn |
|---|---|
| Tổng quan Admin/Staff | [http://localhost:5173/admin](http://localhost:5173/admin) |
| Danh sách ô tô điện | [http://localhost:5173/admin/vehicles](http://localhost:5173/admin/vehicles) |
| Danh sách trạm | [http://localhost:5173/admin/stations](http://localhost:5173/admin/stations) |

Lưu ý: Các đường dẫn trên cần tương ứng với cấu hình routing thực tế của dự án.

## 5. Kiểm tra và xây dựng dự án

Sau khi cài đặt thư viện, thực hiện kiểm tra khả năng build của ứng dụng.

Nếu đang ở thư mục `frontend`, chạy:

```bash
npm run build
```

Nếu quá trình hoàn tất thành công, Vite sẽ tạo thư mục `dist` chứa các tệp đã được đóng gói để triển khai.

Tiếp theo, chạy lại giao diện trong môi trường phát triển:

```bash
npm run dev
```

Mở trang quản trị tại:

http://localhost:5173/admin

### Danh sách kiểm tra

- [ ] Trang tổng quan Admin/Staff hiển thị bình thường.
- [ ] Chuyển sang mục danh sách ô tô điện trên Sidebar.
- [ ] Chuyển sang mục danh sách trạm trên Sidebar.
- [ ] Các đường dẫn điều hướng hoạt động đúng.
- [ ] Mở Developer Tools bằng phím `F12`, kiểm tra tab **Console** để phát hiện lỗi JavaScript.
- [ ] Kiểm tra giao diện và dữ liệu hiển thị trên từng trang.

Lưu ý: Nếu các trang cần dữ liệu từ Backend, hãy đảm bảo Backend đã được khởi chạy và cấu hình API phù hợp.

## 6. Dừng máy chủ và dọn dẹp

Khi hoàn tất kiểm tra, quay lại Terminal đang chạy Vite và nhấn:

```text
Ctrl + C
```

Để xóa thư mục build `dist` nếu không còn cần sử dụng, chạy từ thư mục `frontend`:

```bash
rm -rf dist
```

Nếu muốn quay lại thư mục gốc của dự án, chạy:

```bash
cd ..
```

**Lưu ý:** Lệnh `rm -rf dist` dành cho Linux/macOS hoặc môi trường Git Bash. Trên Windows PowerShell, có thể sử dụng:

```powershell
Remove-Item -Recurse -Force dist
```

Chỉ xóa thư mục `dist` khi đã xác nhận không cần giữ lại bản build hiện tại.

## 7. Một số lỗi thường gặp

### Lỗi `npm: command not found` hoặc không nhận diện được npm

Cài đặt Node.js từ trang chính thức: https://nodejs.org/

Sau khi cài đặt, mở lại Terminal và kiểm tra phiên bản Node.js, npm.

### Lỗi thiếu thư viện

Đảm bảo đã di chuyển vào đúng thư mục `frontend`, sau đó chạy:

```bash
npm install
```

### Lỗi cổng 5173 đã được sử dụng

Vite có thể tự động chọn một cổng khác. Hãy kiểm tra địa chỉ được hiển thị trong Terminal.

### Lỗi khi chạy `npm run build`

Đọc thông báo lỗi trong Terminal để xác định tệp hoặc thành phần gây lỗi, sau đó sửa và chạy lại:

```bash
npm run build
```

---

## 8. Yêu cầu bàn giao tích hợp xác thực (Rolling Session & Refresh Token Rotation)

> **Lưu ý:** Backend đã triển khai cơ chế Rolling Session & Refresh Token Rotation; phần tích hợp dưới đây là hợp đồng bàn giao để Frontend triển khai (hiện giao diện vẫn đang dùng dữ liệu mock).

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
   - Chi tiết bảng mã lỗi và kịch bản kiểm thử trình duyệt xem tại mục 6 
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
