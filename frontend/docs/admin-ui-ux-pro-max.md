# Quy chuẩn Thiết kế Khu vực Vận hành Admin (`/admin/*`, Issue #16)

Cập nhật: **31/12/2026** · Nhánh: `feat/admin-ui-ux-pro-max`  
Công cụ tham chiếu: `nextlevelbuilder/ui-ux-pro-max-skill` (`search.py` với `--design-system --variance 4 --motion 2 --density 8`, `--domain ux`, `--domain chart`, `--stack react`).

---

## 1. Kiến trúc Pattern & Design Dials

- **Pattern:** *App Shell (Sidebar + Filterable Data Table + Detail Panel)* — tối ưu tốc độ quét dữ liệu, điều hướng bàn phím và mật độ thông tin vận hành.
- **Design Dials:** `variance: 4/10` (cân bằng, nhất quán), `motion: 2/10` (micro-interaction tinh tế, tôn trọng `prefers-reduced-motion`), `density: 8/10` (phù hợp dashboard nội bộ).
- **Đồng bộ thương hiệu:** Giữ nguyên bộ màu *Eco Forest Green / Electric Lime* và hệ font `Plus Jakarta Sans` + `Inter` + `Be Vietnam Pro` từ `src/styles/evride-tokens.css` (thay vì ghi đè sang bảng màu OLED/Fira riêng lẻ để đồng nhất giữa `#15` và `#16`).

---

## 2. Token Hóa & Dark Mode (`.admin-container`)

Toàn bộ màu biểu đồ, nút nguy hiểm, tooltip, sao đánh giá và skeleton đều được đóng gói thành CSS variables trong `.admin-container` (Light mode) và `[data-theme='dark'] .admin-container` (Dark mode) tại `src/styles/admin.css`:

| Nhóm | Token | Mục đích |
| --- | --- | --- |
| Biểu đồ | `--chart-1` .. `--chart-8`, `--chart-muted`, `--chart-grid` | Màu phân biệt rõ trên cả nền sáng và nền tối |
| Tooltip biểu đồ | `--chart-tooltip-bg`, `--chart-tooltip-ink` | Hiển thị chi tiết sắc nét không dùng hex cứng |
| Nút nguy hiểm | `--btn-danger-bg`, `--btn-danger-hover`, `--btn-danger-ink` | Tương phản chữ/nền chuẩn WCAG AA ở cả Light & Dark |
| Skeleton | `--skeleton-base`, `--skeleton-highlight` | Hiệu ứng shimmer nhẹ, tự tắt khi `prefers-reduced-motion` |
| Đánh giá | `--rating-star-active`, `--rating-star-muted` | Icon SVG `star` thay cho ký tự thô `★` |

Ngoài ra, các màu hex cứng ở `.fleet-bar-seg`, `.toast-viewport .toast-*`, `.private-image-preview`, `.state-icon.is-error` và `.form-field-invalid` đều đã chuyển sang token ngữ nghĩa (`--success`, `--warning`, `--danger`, `--badge-info-ink`, `--alert-line`, `--bg-surface`).

---

## 3. Cải tiến UX theo Pre-Delivery Checklist của `ui-ux-pro-max`

- [x] **Không dùng emoji / ký tự biểu tượng thô:** Thay `★` trong `RentalDetailPage.jsx` bằng icon SVG `<Icon name="star" />` từ `src/lib/icons.jsx`.
- [x] **Giảm giật bố cục (CLS < 0.1):** Bổ sung `TableSkeleton` và `StatGridSkeleton` (`role="status"`, `aria-busy="true"`, nhãn `.sr-only`) cho `DataTable`, `AdminDashboard` và `OperationalAnalyticsPage`.
- [x] **Biểu đồ hỗ trợ bàn phím & dữ liệu rõ ràng:** `PeakHoursChart` và `RevenueStackedChart` dùng gridlines ngang, bo góc cột, hỗ trợ `Tab` / `focus` / `click` / `hover` với `aria-pressed`, giữ khung `.chart-tooltip` cố định chiều cao để không nhảy layout.
- [x] **Bảng dữ liệu dễ quét:** `thead th` dạng `sticky top: 0`, `font-variant-numeric: tabular-nums` đồng loạt cho số tiền/KPI/tỷ lệ lấp đầy, bổ sung thanh tỷ lệ lấp đầy trực quan (`occupancy-track`) đi kèm nhãn `%` rõ ràng.
- [x] **Clean CSS & Responsive:** Loại bỏ khối khai báo trùng bị ghi đè hoàn toàn ở đầu `admin.css`, bảo toàn đầy đủ breakpoints `375px / 480px / 768px / 960px / 1024px / 1280px / 1440px` và chế độ `prefers-reduced-motion`.
