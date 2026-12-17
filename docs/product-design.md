# Sản phẩm và giao diện EVRide

EVRide V1 mô phỏng dịch vụ thuê xe máy điện theo trạm. Trước khi giữ xe, khách cần biết xe ở đâu, còn bao nhiêu pin, giá thuê và tiền cọc. Khi đang đi, khách cần phân biệt tiền tạm tính với khoản phải trả và biết khi nào cước dừng.

[Phạm vi V1](requirements.md) mô tả quyền của từng vai trò. [Quyết định nghiệp vụ](v1-decisions.md) quy định điều kiện thuê, cách tính cước và xử lý sự cố. Khi đối chiếu trường dữ liệu hoặc mã lỗi, dùng [hợp đồng API](api-contract.md). [Bảng thuật ngữ](GLOSSARY.md) giải thích các khái niệm dùng chung trên giao diện.

## Từ tìm xe đến quyết toán

| Thời điểm | Điều khách cần thấy |
| --- | --- |
| Tìm trạm và chọn xe | Hiển thị số xe cho thuê được, chỗ trống, pin, giá và cọc theo dữ liệu API. Khi thiếu chính sách giá, báo rõ lý do và dừng thao tác. Giá trị thiếu không được hiển thị thành 0 đồng. |
| Giữ xe | Tài khoản khách cần đủ điều kiện thuê và có CCCD đã xác minh. Mỗi khách chỉ có một lượt giữ hoặc chuyến chưa giải quyết. Thời gian giữ là 30 phút, không gia hạn. Dùng hạn giữ do máy chủ trả về để đếm ngược. |
| Nhận xe và di chuyển | Nhân viên bàn giao xe. Cước bắt đầu từ `actual_start_time`. Hiển thị riêng giá 30 phút đầu, giá mỗi phút thêm và tiền cọc theo mức đã chốt lúc giữ xe. Phút lẻ sau 30 phút đầu được làm tròn lên. |
| Chọn trạm trả | Khách có thể trả tại trạm còn chỗ. [Luồng trả xe](../frontend/src/features/customer/useReturnFlow.js) chỉ hiển thị báo giá của đúng tài khoản, chuyến và trạm đang chọn. Xin báo giá hoặc gửi phiếu sự cố không tự dừng cước. |
| Chờ quyết toán | Sau khi nhân viên tiếp nhận xe, trạng thái `RETURN_PENDING` có nghĩa là **Chờ quyết toán**. Thời gian và cước ước tính dừng ở mốc máy chủ ghi nhận. Khách chưa thể bắt đầu chuyến khác. |
| Hoàn tất | Máy chủ quyết toán và cấp hóa đơn. Khuyến mãi chỉ giảm tiền thuê. Tiền cọc dùng để cấn trừ tiền thuê và hoàn phần dư. Bồi thường sự cố được xử lý riêng ngoài ví demo. |

Số tiền trên giao diện dùng đơn vị đồng. [Quy tắc tính cước](../frontend/src/lib/billing.js) phục vụ ước tính và giải thích các khoản tiền. Khi có chênh lệch, lấy báo giá và hóa đơn của máy chủ làm căn cứ.

## Màn hình và dữ liệu

- **Trang chủ và bản đồ** — [Trang chủ](../frontend/src/features/landing/LandingPage.jsx) nhận từ khóa tìm trạm từ thanh điều hướng và chuyển tới danh sách trạm. [Danh mục](../frontend/src/features/catalog/useCatalog.js) cung cấp dữ liệu xe và trạm. Khách có thể xem bản đồ công khai tại `/map`. Chọn xe mở hộp đăng ký cho khách chưa đăng nhập hoặc đưa khách đã đăng nhập tới bước giữ xe.
- **Cổng khách hàng** — [Khung điều hướng](../frontend/src/features/customer/CustomerLayout.jsx) kết nối tổng quan, bản đồ, chuyến đi, ví, lịch sử, hồ sơ và hỗ trợ. Trạng thái ví, giấy tờ và chuyến đi dùng chung [dữ liệu theo tài khoản](../frontend/src/lib/customerResources.js). Mỗi khu vực cần có trạng thái đang tải, trống, lỗi và thử lại. Khi đổi tài khoản, ẩn cả dữ liệu và lỗi của chủ cũ.
- **Ví demo** — Khi bật `DEMO_PAYMENTS_ENABLED`, khách gửi yêu cầu nạp và nhận trạng thái `PENDING`. Chỉ cập nhật số dư sau khi nhân viên hoặc quản lý duyệt. Nếu đã đạt giới hạn chờ duyệt, hướng dẫn khách đợi xử lý. Khi gửi lại một giao dịch chưa rõ kết quả, giữ [khóa chống trùng](../frontend/src/lib/idempotency.js) của đúng chủ tài khoản và nội dung yêu cầu.
- **Hành trình** — [GPS mô phỏng](../frontend/src/features/customer/useLiveTelemetry.js) lấy điểm mới nhất và lịch sử của chuyến đang chạy mỗi 15 giây. Điểm quá hạn không chứng minh vị trí hiện tại. Vị trí GPS không quyết định thời điểm trả xe.
- **Hỗ trợ** — Khách gửi phiếu kèm bằng chứng. Nhân viên xác minh sự cố theo quy trình vận hành. Câu trả lời FAQ liên kết tới [nguồn do backend công bố](../backend/app/services/faq.py). Chỉ dùng dữ liệu đã kiểm chứng cho số liệu, đánh giá và thông tin vận hành. Ghi rõ khi dữ liệu là mô phỏng.
- **Vận hành** — `/admin/*` dành cho `STAFF` và `MANAGER`. Các thao tác quản lý xe, bàn giao, duyệt ví, kiểm tra giấy tờ và xử lý sự cố tuân theo quyền từng vai trò. Giao diện khách không sử dụng các trường nội bộ dành cho nhân viên.

## Hình ảnh và tương tác

[Token giao diện](../frontend/src/styles/evride-tokens.css) quy định màu, phông chữ, bo góc và bóng đổ. Khai báo biến theo vùng giao diện, tránh ghi đè `:root` và `body` trong CSS tính năng. Khu vực quản trị giữ kiểu chữ riêng.

- Dùng xanh đậm làm nền nhận diện và xanh chanh cho điểm nhấn. Dùng `--primary` cho màu chính theo giao diện sáng hoặc tối. Chỉ dùng `--brand-lime` ở vị trí cần giữ cùng màu trong cả hai chế độ. [Bộ chọn giao diện](../frontend/src/lib/theme.jsx) hỗ trợ sáng, tối và theo hệ thống.
- Dùng Plus Jakarta Sans cho tiêu đề, Inter cho nội dung và chữ số có độ rộng đồng đều cho tiền, thời gian. Dùng tiếng Việt ngắn gọn và [nhãn trạng thái chung](../frontend/src/lib/statusVocabulary.js). Luôn có nhãn chữ đi kèm màu báo trạng thái.
- [Ảnh đầu trang](../frontend/src/features/landing/Hero.jsx) dùng `hero-pixel-station.webp` khi sáng và `hero-pixel-station-dark.webp` khi tối. Nếu ảnh tối lỗi, dùng ảnh sáng. Nếu ảnh chính của giao diện sáng lỗi, dùng `hero-evride.jpg`. Chân trang dùng `footer-terrain-halftone.webp` khi sáng và họa tiết chấm bằng CSS khi tối. Các ảnh nằm trong [thư mục tài nguyên](../frontend/public/images/).
- [Điều hướng cổng khách](../frontend/src/styles/customer/customer-shell-responsive.css) dùng thanh bên từ 1280 px, cột biểu tượng từ 768 đến 1279 px, thanh dưới và ngăn “Thêm” trên màn hình nhỏ hơn. Chừa khoảng trống cho thanh dưới và vùng an toàn của thiết bị.
- Giữ viền tiêu điểm khi dùng bàn phím, đặt tên cho nút biểu tượng và dùng vùng chạm tối thiểu 44 × 44 px. [Hộp thoại](../frontend/src/lib/overlay.jsx) giữ tiêu điểm bên trong, cho phép Escape đóng lớp trên cùng và trả tiêu điểm về nút mở. Gắn lỗi với trường nhập và dùng `role="status"` hoặc `role="alert"` cho thông báo.
- Tôn trọng `prefers-reduced-motion`. Ưu tiên chuyển động bằng `opacity` và `transform`. Với [bản đồ Leaflet](../frontend/src/features/map/StationMap.jsx), tránh `transform`, `filter` và `perspective` trên phần tử bao ngoài. Gọi `invalidateSize()` sau khi hiện lại hoặc đổi kích thước bản đồ.

## Kiểm tra giao diện

Kiểm tra ở 375, 768 và 1280 px trong cả hai giao diện sáng và tối. Nội dung không được tràn ngang hoặc bị thanh điều hướng che. Thử bàn phím, chế độ giảm chuyển động, lỗi ảnh và tải lại dữ liệu. Với thay đổi liên quan đến chuyến đi, kiểm tra lần lượt khi chưa có chuyến, đang giữ xe, đang thuê và chờ quyết toán.

Xem [hướng dẫn frontend](../frontend/README.md) để chạy kiểm thử và [quyết định kiến trúc về thao tác ghi](adr/0001-no-mutation-module.md) để hiểu cách từng màn hình xử lý giao dịch.
