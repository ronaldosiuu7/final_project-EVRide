# Khai báo sử dụng AI

- **Công cụ sử dụng:** Google Gemini.
- **Phạm vi áp dụng:** Hỗ trợ khởi tạo khung dự án (React/Vite), viết CSS/giao diện cơ bản cho khu vực Admin và sinh dữ liệu mẫu (mock data).

## 30/11/2026 – Landing page khách hàng (Issue #15)

- **Công cụ sử dụng:** AI agent (OpenCode), phối hợp các skill `ui-ux-pro-max`, `web-design-guidelines`, `emil-design-eng`, `impeccable`.
- **Phạm vi:** Design system + API client/auth (CSRF, `credentials: include`, `X-Session-ID`, single-flight refresh), landing page public-first, auth modal trong trang, auth gate khi chọn xe, trạm/xe, bảng giá, ưu đãi, FAQ, footer; không đụng vào giao diện STAFF/MANAGER (Issue #16).
- **Kiểm chứng:** `npm run build` thành công; audit giao diện ở 390/768/1440px; kiểm tra luồng đăng nhập/đăng xuất, auth gate, claim mã, FAQ, drawer trạm bằng API mock cục bộ (chỉ để audit, không nằm trong repo). Không có component app di động/QR tải app.

## 30/11/2026 – E2E live browser toàn trình Issue #15

- **Công cụ sử dụng:** AI agent (OpenCode) + Browser MCP thật, backend FastAPI thật; script dữ liệu QA tạm đặt ngoài repo và đã xóa.
- **Phạm vi:** Chạy tương tác 8 nhóm (Landing → Pha 6 + motion/cô lập `/admin`); sửa 2 lỗi frontend: `RentalsPage.reload()` chặn form giữ xe khi có chuyến terminal kèm `?vehicleId=`, và copy lỗi thời "sẽ bổ sung ở Pha 3/4" trên tổng quan; bỏ pill tab trùng thanh xanh, giữ một underline của nút active.
- **Kiểm chứng:** `npm run build` PASS; 0 console error/pageerror; 0 file Issue #16 bị chạm; auth gate, idempotency, 422, hủy/giữ, KYC blob, GPS demo, báo giá, review, ticket/sự cố đều chạy trên backend thật; ảnh và script tạm đã dọn.
- **Công cụ sử dụng:** Google Gemini / trợ lý lập trình AI trong IDE.
- **Phạm vi áp dụng:**
  - Hỗ trợ khởi tạo khung dự án React/Vite, CSS responsive và bộ component UI dùng chung (`src/components/ui/`).
  - Hỗ trợ triển khai các màn hình vận hành STAFF/MANAGER (`fleet`, `prices`, `users`, `topups`, `documents`, `promotions`, `rentals`, `check-ins`, `tickets`, `maintenance`, `incidents`), sổ cái bút toán ví khách hàng, tích hợp 3 API báo cáo doanh thu/tài chính thật (`analytics`) và giao diện/fixture theo đặc tả cho 5 báo cáo mở rộng.
  - Hỗ trợ gia cố bảo mật frontend theo checklist pentest (`ErrorBoundary`, tắt source map production, chặn path traversal, kiểm tra magic bytes ảnh tải lên/tải xuống, che mặc định số CCCD, cấu hình `Referrer-Policy` & HTTP header `X-Content-Type-Options: nosniff`, che chi tiết lỗi `5xx`).
  - Hỗ trợ viết unit/contract tests (`tests/operations.test.mjs`) và tài liệu hướng dẫn tích hợp/triển khai/kiểm thử trong `frontend/README.md`.
- **Kiểm tra lại bởi người thực hiện:** Đã đối chiếu trực tiếp từng endpoint và Pydantic schema trong `backend/app/api/v1/` và `backend/app/schemas/`, kiểm tra bằng `npm.cmd test` và `npm.cmd run build`.

## 31/12/2026 – Nâng cấp giao diện vận hành #16 theo `ui-ux-pro-max-skill`

- **Công cụ sử dụng:** `nextlevelbuilder/ui-ux-pro-max-skill` (`search.py` chạy cục bộ ngoài repo) kết hợp trợ lý lập trình AI.
- **Phạm vi:** Token hóa Dark/Light mode và dọn trùng lặp trong `frontend/src/styles/admin.css`; bổ sung `TableSkeleton` và `StatGridSkeleton` (`StateBoxes.jsx`, `DataTable.jsx`, `AdminDashboard.jsx`, `OperationalAnalyticsPage.jsx`); chuyển biểu đồ `PeakHoursChart.jsx` và `RevenueStackedChart.jsx` sang token màu kèm gridlines và trạng thái bàn phím `aria-pressed`; thêm thanh tỷ lệ lấp đầy trạm (`tabular-nums`) và thay ký tự sao `★` trong `RentalDetailPage.jsx` bằng SVG `<Icon name="star" />`.
- **Tài liệu quy chuẩn:** `frontend/docs/admin-ui-ux-pro-max.md`.
- **Kiểm chứng:** `npm.cmd test`, `npm.cmd run test:node`, `npm.cmd run lint`, `npm.cmd run build`.
