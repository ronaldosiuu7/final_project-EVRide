/**
 * Helpers chuẩn hóa hiển thị số tiền cọc còn giữ và danh sách lỗi tài chính sự cố.
 */

export function getIncidentDepositHeld({ financeSummary }) {
  if (!financeSummary) return null;
  const val = financeSummary.deposit_remaining_held;
  return val === undefined || val === null ? null : val;
}

export function collectFinanceErrors({ rentPreviewError, financeError }) {
  const errors = [];
  if (rentPreviewError) {
    errors.push({ label: 'Tạm tính tiền thuê', error: rentPreviewError });
  }
  if (financeError) {
    errors.push({ label: 'Tổng hợp tài chính', error: financeError });
  }
  return errors;
}
