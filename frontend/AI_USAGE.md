# Khai báo sử dụng AI

- **Công cụ sử dụng:** Google Gemini / trợ lý lập trình AI trong IDE.
- **Phạm vi áp dụng:**
  - Hỗ trợ khởi tạo khung dự án React/Vite, CSS responsive và bộ component UI dùng chung (`src/components/ui/`).
  - Hỗ trợ triển khai các màn hình vận hành STAFF/MANAGER (`fleet`, `prices`, `users`, `topups`, `documents`, `promotions`, `rentals`, `check-ins`, `tickets`, `maintenance`, `incidents`), sổ cái bút toán ví khách hàng, tích hợp 3 API báo cáo doanh thu/tài chính thật (`analytics`) và giao diện/fixture theo đặc tả cho 5 báo cáo mở rộng.
  - Hỗ trợ gia cố bảo mật frontend theo checklist pentest (`ErrorBoundary`, tắt source map production, chặn path traversal, kiểm tra magic bytes ảnh tải lên/tải xuống, che mặc định số CCCD, cấu hình `Referrer-Policy` & HTTP header `X-Content-Type-Options: nosniff`, che chi tiết lỗi `5xx`).
  - Hỗ trợ viết unit/contract tests (`tests/operations.test.mjs`) và tài liệu hướng dẫn tích hợp/triển khai/kiểm thử trong `frontend/README.md`.
- **Kiểm tra lại bởi người thực hiện:** Đã đối chiếu trực tiếp từng endpoint và Pydantic schema trong `backend/app/api/v1/` và `backend/app/schemas/`, kiểm tra bằng `npm.cmd test` và `npm.cmd run build`.
