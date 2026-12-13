// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  DOCUMENT_TYPES,
  isCreditWalletTransactionType,
  labelForDocumentStatus,
  labelForDocumentType,
  labelForRentalStatus,
  labelForTicketStatus,
  labelForVehicleStatus,
  labelForWalletTransactionStatus,
  labelForWalletTransactionType,
  resolveStatus,
} from './statusVocabulary.js';

// Characterisation tables: exact strings/tones previously hard-coded on
// WalletPage, SupportPage, ProfilePage, HistoryPage and the catalog.
// If a row here changes, a visible string changed. Assertions go through
// the public helpers only (labelFor* / resolveStatus) — the raw tables
// and their projections are module internals, not contract.
const RENTAL_TABLE = [
  ['RESERVED', 'Đang giữ xe', 'warning'],
  ['IN_RENT', 'Đang thuê', 'info'],
  ['RETURN_PENDING', 'Chờ nhân viên tiếp nhận', 'warning'],
  ['COMPLETED', 'Hoàn tất', 'success'],
  ['CANCELLED', 'Đã hủy', 'neutral'],
  ['EXPIRED', 'Hết hạn giữ', 'neutral'],
  ['STOLEN', 'Xe bị mất', 'danger'],
  ['INCIDENT_PENDING', 'Sự cố chờ xử lý', 'danger'],
  ['CLOSED_INCIDENT', 'Sự cố đã đóng', 'neutral'],
];

const WALLET_STATUS_TABLE = [
  ['PENDING', 'Đang xử lý', 'warning'],
  ['SUCCESS', 'Thành công', 'success'],
  ['FAILED', 'Thất bại', 'danger'],
];

const WALLET_TYPE_TABLE = [
  ['TOPUP', 'Nạp tiền', true],
  ['WITHDRAW', 'Rút tiền', false],
  ['RENTAL_PAYMENT', 'Thanh toán thuê', false],
  ['RENTAL_DEPOSIT', 'Cọc giữ xe', false],
  ['RENTAL_REFUND', 'Hoàn cọc', true],
  ['COMPENSATION_PAYMENT', 'Bồi thường', false],
  ['COMPENSATION_REFUND', 'Hoàn bồi thường', true],
];

const TICKET_TABLE = [
  ['OPEN', 'Mở', 'warning'],
  ['IN_PROGRESS', 'Đang xử lý', 'info'],
  ['RESOLVED', 'Đã giải quyết', 'success'],
  ['CLOSED', 'Đã đóng', 'neutral'],
];

const DOCUMENT_STATUS_TABLE = [
  ['PENDING', 'Chờ duyệt', 'warning'],
  ['VERIFIED', 'Đã xác minh', 'success'],
  ['REJECTED', 'Bị từ chối', 'danger'],
];

const VEHICLE_TABLE = [
  ['AVAILABLE', 'Sẵn sàng', 'success'],
  ['RESERVED', 'Đã giữ xe', 'warning'],
  ['IN_RENT', 'Đang thuê', 'info'],
  ['RETURN_PENDING', 'Chờ trả xe', 'warning'],
  ['MAINTENANCE', 'Đang bảo trì', 'warning'],
  ['INCIDENT_PENDING', 'Sự cố chờ xử lý', 'danger'],
];

describe('rental vocabulary', () => {
  it.each(RENTAL_TABLE)('%s -> %s / %s', (status, label, tone) => {
    expect(labelForRentalStatus(status)).toBe(label);
    expect(resolveStatus('rental', status)).toEqual({ label, tone });
  });
});

describe('wallet transaction vocabulary', () => {
  it.each(WALLET_STATUS_TABLE)('status %s -> %s / %s', (status, label, tone) => {
    expect(labelForWalletTransactionStatus(status)).toBe(label);
    expect(resolveStatus('walletTransaction', status)).toEqual({ label, tone });
  });

  it.each(WALLET_TYPE_TABLE)('type %s -> %s (credit=%s)', (type, label, credit) => {
    expect(labelForWalletTransactionType(type)).toBe(label);
    expect(isCreditWalletTransactionType(type)).toBe(credit);
  });

  it('credits exactly the topup/refund types', () => {
    expect(WALLET_TYPE_TABLE.filter(([, , credit]) => credit).map(([type]) => type).sort())
      .toEqual(['COMPENSATION_REFUND', 'RENTAL_REFUND', 'TOPUP']);
  });
});

describe('ticket vocabulary', () => {
  it.each(TICKET_TABLE)('%s -> %s / %s', (status, label, tone) => {
    expect(labelForTicketStatus(status)).toBe(label);
    expect(resolveStatus('ticket', status)).toEqual({ label, tone });
  });
});

describe('document vocabulary', () => {
  it.each(DOCUMENT_STATUS_TABLE)('%s -> %s / %s', (status, label, tone) => {
    expect(labelForDocumentStatus(status)).toBe(label);
    expect(resolveStatus('document', status)).toEqual({ label, tone });
  });

  it('keeps document types in select order with their labels', () => {
    expect(DOCUMENT_TYPES).toEqual([
      { value: 'CCCD', label: 'CCCD' },
      { value: 'PASSPORT', label: 'Hộ chiếu' },
      { value: 'DRIVER_LICENSE', label: 'Bằng lái' },
    ]);
    expect(labelForDocumentType('PASSPORT')).toBe('Hộ chiếu');
  });
});

describe('vehicle vocabulary', () => {
  it.each(VEHICLE_TABLE)('%s -> %s / %s', (status, label, tone) => {
    expect(labelForVehicleStatus(status)).toBe(label);
    expect(resolveStatus('vehicle', status)).toEqual({ label, tone });
  });
});

describe('unknown-status fallbacks (the old per-page inline fallbacks)', () => {
  const helpers = [
    ['rental', labelForRentalStatus],
    ['walletTransaction', labelForWalletTransactionStatus],
    ['ticket', labelForTicketStatus],
    ['document', labelForDocumentStatus],
  ];

  it.each(helpers)('%s: raw label, neutral tone', (domain, labelFor) => {
    expect(labelFor('SOME_FUTURE_STATUS')).toBe('SOME_FUTURE_STATUS');
    expect(resolveStatus(domain, 'SOME_FUTURE_STATUS')).toEqual({ label: 'SOME_FUTURE_STATUS', tone: 'neutral' });
  });

  it('vehicle falls back to raw status, then empty string', () => {
    expect(labelForVehicleStatus('SOME_FUTURE_STATUS')).toBe('SOME_FUTURE_STATUS');
    expect(labelForVehicleStatus(undefined)).toBe('');
    expect(labelForVehicleStatus('')).toBe('');
  });

  it('unknown domain via resolveStatus keeps raw label + neutral tone', () => {
    expect(resolveStatus('nope', 'OPEN')).toEqual({ label: 'OPEN', tone: 'neutral' });
    expect(resolveStatus('ticket', undefined)).toEqual({ label: undefined, tone: 'neutral' });
  });

  it('wallet type helper falls back to the raw type', () => {
    expect(labelForWalletTransactionType('FUTURE_TYPE')).toBe('FUTURE_TYPE');
    expect(labelForDocumentType('FUTURE_DOC')).toBe('FUTURE_DOC');
    expect(isCreditWalletTransactionType('FUTURE_TYPE')).toBe(false);
  });
});

// StatusBadge delegation tests live in features/customer/statusVocabulary.test.jsx.
