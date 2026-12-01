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
