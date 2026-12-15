# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary:** Khách đô thị cần di chuyển chuyến ngắn giữa các trạm trong thành phố (xác nhận 12/12/2026). Họ tìm trạm gần mình, xem xe/pin/giá, giữ xe, nhận xe từ nhân viên và trả tại trạm bất kỳ còn chỗ.
- **Điều kiện khách (V1 demo):** từ đủ 16 tuổi (theo giờ `Asia/Ho_Chi_Minh`), tài khoản `CUSTOMER` ở trạng thái `ACTIVE`, chỉ cần CCCD còn hiệu lực và đã xác thực (`VERIFIED`); không yêu cầu bằng lái xe hoặc hộ chiếu. Nguồn: `docs/v1-decisions.md` mục 4.
- **Secondary:** `STAFF` thực hiện pickup/return/move tại mọi trạm; `MANAGER` quản trị toàn hệ thống, duyệt xác minh và xử lý sự cố (nguồn: `docs/v1-decisions.md` mục 11, `docs/requirements.md`).

## Product Purpose

EVRide là hệ thống cho thuê **xe máy điện theo trạm**, tính cước theo phút. Khách giữ xe 30 phút, nhân viên bàn giao/nhận lại xe, cước được khóa bằng snapshot giá tại thời điểm giữ xe, và khách có thể trả tại trạm bất kỳ còn chỗ trống.

**Phạm vi hiện tại là demo V1 để bảo vệ/chấm điểm** (xác nhận 12/12/2026): toàn bộ tiền trong hệ thống là tiền mô phỏng (`DEMO_PAYMENTS_ENABLED`), GPS là GPS demo, và bồi thường sự cố được định giá/thương lượng/thanh toán **ngoài hệ thống**, backend chỉ ghi nhận kết quả đã xác nhận. Thành công ở V1 nghĩa là các luồng thuê/trả thường, ví demo, khuyến mãi, báo sự cố và quyết toán chạy đúng các quyết định đã chốt trong `docs/v1-decisions.md` (bản R2 và cập nhật 13/11/2026).

## Positioning

Cơ chế không đối thủ theo ngày/tháng nào sao chép đúng sự thật được ở V1:

- **Theo trạm, tính từng phút:** tối thiểu 10.000đ cho 30 phút đầu, sau đó 350đ/phút (phần lẻ làm tròn lên); không phí mở khóa, không phụ thu trả khác trạm, không trần ngày trong V1.
- **Giá khóa tại lúc giữ xe:** lưu snapshot giá 30 phút đầu, giá phút thêm, cọc, mẫu xe và phiên bản chính sách; thay đổi giá sau đó chỉ áp dụng cho lượt giữ mới.
- **Nhân viên bàn giao/nhận xe:** cước dừng tại `return_initiated_at` khi nhân viên kiểm tra nhận xe thực tế, không suy đoán từ vị trí GPS.
- **Tiền cọc tách bạch:** cọc demo 100.000đ/xe chỉ dùng cấn trừ tiền thuê và hoàn phần dư về ví; không trừ/cấn/hoàn bồi thường qua ví hoặc cọc nội bộ.

## Operating Context

- Khách dùng web (landing, bản đồ trạm Leaflet, cổng khách `/app/*`) để tìm trạm, đặt/giữ xe, theo dõi chuyến, nạp ví demo, báo sự cố kèm ảnh và đánh giá chuyến đã hoàn thành.
- Nhân viên dùng `/admin/*` để quản lý trạm/xe/giá/tài khoản, xác thực khách, tiếp nhận và trả xe, theo dõi danh sách kiểm tra sau 24 giờ, tạo phiếu bảo trì và xử lý thu hồi xe.
- Môi trường vận hành V1 là demo: dữ liệu seed, ví mô phỏng, GPS mô phỏng (dữ liệu cũ hơn 60 giây bị đánh dấu stale, không dùng để kết luận vị trí hiện thời).

## Capabilities and Constraints

- **Đã có ở V1:** đăng ký/đăng nhập và xác thực 2 bước; xem trạm/xe/pin/giá động (`rentable_vehicles`, `free_slots` truy vấn động); giữ xe 30 phút không gia hạn; mỗi khách tối đa một lượt giữ/chuyến chưa giải quyết; giới hạn 3 lần hủy/hết hạn mỗi ngày; pin tối thiểu 30% khi đặt và bàn giao; báo sự cố kèm ảnh không tự dừng cước; kiểm tra lần đầu sau 24 giờ từ lúc pickup (`CONTINUE_RENTAL` / `NO_ANSWER` / `ESCALATE`); khuyến mãi `PERCENTAGE`/`FIXED_AMOUNT`, mỗi lượt tối đa một mã, chỉ giảm tiền thuê.
- **Ràng buộc không được suy đoán:** khi thiếu cấu hình giá/cọc/ngưỡng bắt buộc, API trả `503 POLICY_NOT_CONFIGURED`, không âm thầm dùng 0 hoặc giá mặc định (`docs/v1-decisions.md` nguyên tắc).
- **Tiền tệ:** VND dạng chuỗi thập phân (`"10000.00"`), tổng tiền thuê sau giảm giá làm tròn đến 1 đồng bằng `HALF_UP`; không dùng float để tính tiền.
- **Chưa chốt (undecided):** phương án thanh toán thật và đối soát production; GPS thật và kho ảnh production; phân công nhân viên theo trạm. Các mục này nằm ngoài phạm vi demo V1.
- **Hoãn sau demo (quyết định 12/12/2026):** trạm yêu thích và lịch sử tìm kiếm gần đây cho khách — không thuộc phạm vi V1 demo/bảo vệ.

## Brand Commitments

- Tên EVRide; giao diện tiếng Việt, giọng plain-spoken, nêu rõ cọc/giá/cách tính trước khi khách xác nhận giữ xe (mẫu sẵn có trong `frontend/src/features/landing/`).
- Hero dùng artwork riêng của hệ thống (`frontend/public/images/hero-pixel-station.png`, bản dark tương ứng) và ảnh trạm/xe thật trong `frontend/public/images/stations|vehicles/`.
- Chỉ hiển thị thông tin đã có nguồn: FAQ mỗi câu gắn nguồn tài liệu nội bộ (đã có 12 câu, yêu cầu tối thiểu 10 — `docs/requirements.md`); không bịa đánh giá, số liệu hay câu chuyện khách hàng chưa có thật.

## Evidence on Hand

- Quyết định sản phẩm đã duyệt: `docs/v1-decisions.md` (R2, duyệt 01–02/11/2026; cập nhật sự cố 12–13/11/2026), `docs/requirements.md` (phạm vi chức năng V1, cập nhật 13/11/2026).
- Hợp đồng tích hợp: `docs/api-contract.md`, `docs/architecture.md`, `docs/database.md`.
- Hệ thống thiết kế tham chiếu (chưa phải nguồn sự thật runtime): `design-system/evride/MASTER.md` kèm note runtime-alignment; tokens runtime nằm trong `frontend/src/styles/evride-tokens.css`.
- Ảnh demo thật của hệ thống/seed: `frontend/public/images/`.
- **Không có sẵn, không được bịa:** testimonial khách hàng, số liệu vận hành thật, báo chí, hay bằng chứng nhu cầu thị trường ngoài phạm vi demo.

## Product Principles

1. **Minh bạch tiền trước khi thuê:** giá, cọc, cách làm tròn và snapshot hiển thị trước lúc khách xác nhận; không phí ẩn.
2. **Không suy đoán nghiệp vụ:** thiếu chính sách/giá thì báo rõ và dừng, không tự điền số 0 hay mặc định thay.
3. **Tách bạch tiền thuê, cọc và bồi thường:** bồi thường xử lý ngoài hệ thống; hệ thống chỉ cấn cọc vào tiền thuê và hoàn dư.
4. **Trạng thái thật thay vì phỏng đoán:** xe chỉ thuê được khi dữ liệu động thỏa điều kiện; GPS cũ bị đánh dấu stale thay vì trình bày như vị trí hiện thời.
5. **Demo trung thực về phạm vi:** mọi bề mặt đang dùng tiền/GPS mô phỏng phải tự nhận là mô phỏng, không ngụy trang production.

## Accessibility & Inclusion

- Chuẩn hiện hữu trong code: skip-link, focus-visible nhìn thấy được, touch target tối thiểu 44px, tôn trọng `prefers-reduced-motion` ở CSS và JS, heading/aria đầy đủ cho accordion, dialog và thông báo lỗi (`role=alert/status`). Các thay đổi giao diện sau này phải gìn giữ các chuẩn này; chưa có tuyên bố mức WCAG chính thức trong repo.
