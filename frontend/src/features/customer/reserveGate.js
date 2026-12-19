import { formatMoney } from '../../lib/format.js';

// The one pre-reserve gate for customer surfaces (map sheet + rentals
// booking form): KYC verified + wallet covers deposit + first block.
// Returns a blocked-alert descriptor, or null when the reserve may proceed
// (including when wallet/documents simply have not loaded — a failed fetch
// must not false-block; the rentals page and the server own the final
// check, mapped through messageForRentalError on submit).
export function reserveBlockReason({ documents = null, walletBalance = null, requiredBalance = null } = {}) {
  if (documents != null && !documents.some((doc) => doc?.verified_status === 'VERIFIED')) {
    return {
      tone: 'kyc',
      title: 'Cần xác minh giấy tờ KYC',
      text: 'Bạn cần hoàn thiện xác minh giấy tờ trước khi giữ xe. Giấy tờ đã duyệt mới đủ điều kiện thuê.',
      actionLabel: 'Đi tới Hồ sơ & giấy tờ',
      href: '/app/profile',
    };
  }
  if (requiredBalance != null && walletBalance != null && Number(walletBalance) < requiredBalance) {
    return {
      tone: 'wallet',
      title: 'Số dư ví chưa đủ',
      text: `Xe này cần tối thiểu ${formatMoney(requiredBalance)} trong ví (tiền cọc + phí 30 phút đầu). Số dư hiện tại: ${formatMoney(walletBalance)}.`,
      actionLabel: 'Nạp tiền vào Ví',
      href: '/app/wallet',
    };
  }
  return null;
}
