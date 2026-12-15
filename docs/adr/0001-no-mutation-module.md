# ADR-0001 — Không tạo mutation module riêng cho các customer page

- **Trạng thái:** Đã chốt (Round 2, Candidate 5 — vòng architecture review thứ hai).
- **Ngày:** 10/12/2026.

## Bối cảnh

Các mutation phía frontend (nạp ví, giữ/huỷ xe, báo giá trả, cập nhật hồ sơ, nộp giấy tờ KYC, đổi mật khẩu, đánh giá, tạo ticket/báo cáo sự cố, lưu mã khuyến mãi) hiện nằm trong handler của từng page, tự quản busy flag và notice/error cục bộ. Câu hỏi đặt ra: có nên gom thành một module mutation (kiểu `useMutation`) đặt sau một seam chung, song song với module async `useAsync` (vốn chỉ đọc, mutation đã chốt ngoài phạm vi từ candidate C2)?

## Quyết định

Không tạo mutation module. Domain mutations giữ nguyên tại các page, gọi thẳng qua transport seam đã chốt ở candidate C1:

- Idempotency vẫn do transport sở hữu theo intent `scope` + fingerprint (C1/R2C1) — page chỉ truyền `scope`, không module trung gian nào sở hữu lại việc này.
- Auth module không bọc domain mutations (chốt cứng từ candidate C5); auth chỉ sở hữu session lifecycle, modal, notice toàn cục và `returnTo`.
- Lỗi đã chuẩn hoá ở transport (`error.fieldErrors`, `error.code`, `error.message`); page giữ quyền quyết định hiển thị.

## Lý do — deletion test

Phần lặp thật giữa các mutation chỉ khoảng 5 dòng cho mỗi call site: guard `if (busy) return`, đặt busy, xoá lỗi/notice cũ, `finally` tắt busy. Nếu xoá một runner generic tưởng tượng, phần đó quay lại các call site — nhưng toàn bộ phần còn lại vốn đã riêng theo bản chất nên không dời vào sau seam được:

- Validation tiền kiểm khác nhau (số tiền nạp ví, số sao, file/giấy tờ, GPS của báo cáo sự cố).
- Map lỗi khác nhau: `fieldErrors` gán thẳng vào form, lọc subset (đổi mật khẩu), nối chuỗi phẳng (báo giá/giữ xe), map theo mã xung đột (giữ xe), chỉ hiện `message` (nạp ví, huỷ xe, lưu mã).
- Success side-effect khác nhau: reload query, reset form, đóng overlay, `setSubmittedReview`, trả quote về parent, đăng xuất + chuyển trang + mở auth modal.
- Chuỗi nhiều bước: nộp giấy tờ (upload 2 ảnh rồi tạo document, giữ ảnh đã tải khi lỗi), ticket (tạo rồi upload + attach bằng chứng).
- Granularity của busy khác nhau: một flag dùng chung cho giữ/huỷ xe, ba flag riêng trên trang hồ sơ, busy theo từng item khi lưu mã.

Một module gom lifecycle này sẽ shallow: interface của nó (runner + callback thành công/lỗi + chính sách chạy trùng) gần bằng lượng implementation nó xoá được; complexity chỉ dời từ handler sang callback. Leverage thấp, locality không cải thiện tương xứng.

## Hệ quả

Nguyên tắc notice (không đổi hành vi trong candidate này): lỗi gắn với field/ngữ cảnh form ở lại page (persist cạnh form); thông báo thành công/tổng quát qua `showNotice` toàn cục của auth module — đúng như trang hồ sơ hiện tại. Việc migrate các page còn lại sang nguyên tắc này là thay đổi hành vi UI, chỉ làm khi có candidate riêng.

Vòng architecture review sau không nên re-suggest mutation module trừ khi xuất hiện bằng chứng mới: nhiều mutation mới có cùng hình dạng lifecycle thật sự, hoặc một mutation trở nên đủ phức tạp để việc giấu implementation của nó sau seam đem lại leverage đo được.
