// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_STATUS_TONE,
  DOCUMENT_TYPE_LABELS,
  DOCUMENT_TYPES,
  RENTAL_STATUS_LABELS,
  RENTAL_STATUS_TONE,
  TICKET_STATUS_LABELS,
  TICKET_STATUS_TONE,
  VEHICLE_STATUS_LABELS,
  WALLET_CREDIT_TYPES,
  WALLET_TRANSACTION_STATUS_LABELS,
  WALLET_TRANSACTION_STATUS_TONE,
  WALLET_TRANSACTION_TYPE_LABELS,
  isCreditWalletTransactionType,
  labelForDocumentStatus,
  labelForDocumentType,
  labelForRentalStatus,
  labelForTicketStatus,
  labelForVehicleStatus,
  labelForWalletTransactionStatus,
  labelForWalletTransactionType,
  resolveStatus,
  toneForDocumentStatus,
  toneForRentalStatus,
  toneForTicketStatus,
  toneForWalletTransactionStatus,
} from './statusVocabulary.js';
import { RENTAL_STATUS_LABELS as RENTAL_LABELS_VIA_LIFECYCLE, RENTAL_STATUS_TONE as RENTAL_TONE_VIA_LIFECYCLE, labelForRentalStatus as lifecycleLabel } from './rentalLifecycle.js';
import { VEHICLE_STATUS_LABELS as VEHICLE_LABELS_VIA_CATALOG, labelForVehicleStatus as catalogVehicleLabel } from '../catalog/stationCatalog.js';
import { StatusBadge } from './shared.jsx';

// Characterisation tables: exact strings/tones previously hard-coded on
// WalletPage, SupportPage, ProfilePage, HistoryPage (via rentalLifecycle)
// and stationCatalog. If a row here changes, a visible string changed.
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
  ['AVAILABLE', 'Sẵn sàng'],
  ['RESERVED', 'Đã giữ xe'],
  ['IN_RENT', 'Đang thuê'],
  ['RETURN_PENDING', 'Chờ trả xe'],
  ['MAINTENANCE', 'Đang bảo trì'],
  ['INCIDENT_PENDING', 'Sự cố chờ xử lý'],
];

describe('rental vocabulary', () => {
  it.each(RENTAL_TABLE)('%s -> %s / %s', (status, label, tone) => {
    expect(labelForRentalStatus(status)).toBe(label);
    expect(toneForRentalStatus(status)).toBe(tone);
    expect(RENTAL_STATUS_LABELS[status]).toBe(label);
    expect(RENTAL_STATUS_TONE[status]).toBe(tone);
    expect(resolveStatus('rental', status)).toEqual({ label, tone });
  });

  it('owns exactly the nine rental statuses, no more', () => {
    expect(Object.keys(RENTAL_STATUS_LABELS)).toEqual(RENTAL_TABLE.map(([s]) => s));
    expect(Object.keys(RENTAL_STATUS_TONE)).toEqual(RENTAL_TABLE.map(([s]) => s));
  });
});

describe('wallet transaction vocabulary', () => {
  it.each(WALLET_STATUS_TABLE)('status %s -> %s / %s', (status, label, tone) => {
    expect(labelForWalletTransactionStatus(status)).toBe(label);
    expect(toneForWalletTransactionStatus(status)).toBe(tone);
    expect(WALLET_TRANSACTION_STATUS_LABELS[status]).toBe(label);
    expect(WALLET_TRANSACTION_STATUS_TONE[status]).toBe(tone);
    expect(resolveStatus('walletTransaction', status)).toEqual({ label, tone });
  });

  it.each(WALLET_TYPE_TABLE)('type %s -> %s (credit=%s)', (type, label, credit) => {
    expect(labelForWalletTransactionType(type)).toBe(label);
    expect(WALLET_TRANSACTION_TYPE_LABELS[type]).toBe(label);
    expect(isCreditWalletTransactionType(type)).toBe(credit);
  });

  it('owns exactly the credited type set', () => {
    expect([...WALLET_CREDIT_TYPES].sort()).toEqual(['COMPENSATION_REFUND', 'RENTAL_REFUND', 'TOPUP']);
  });
});

describe('ticket vocabulary', () => {
  it.each(TICKET_TABLE)('%s -> %s / %s', (status, label, tone) => {
    expect(labelForTicketStatus(status)).toBe(label);
    expect(toneForTicketStatus(status)).toBe(tone);
    expect(TICKET_STATUS_LABELS[status]).toBe(label);
    expect(TICKET_STATUS_TONE[status]).toBe(tone);
    expect(resolveStatus('ticket', status)).toEqual({ label, tone });
  });
});

describe('document vocabulary', () => {
  it.each(DOCUMENT_STATUS_TABLE)('%s -> %s / %s', (status, label, tone) => {
    expect(labelForDocumentStatus(status)).toBe(label);
    expect(toneForDocumentStatus(status)).toBe(tone);
    expect(DOCUMENT_STATUS_LABELS[status]).toBe(label);
    expect(DOCUMENT_STATUS_TONE[status]).toBe(tone);
    expect(resolveStatus('document', status)).toEqual({ label, tone });
  });

  it('keeps document types in select order with their labels', () => {
    expect(DOCUMENT_TYPES).toEqual([
      { value: 'CCCD', label: 'CCCD' },
      { value: 'PASSPORT', label: 'Hộ chiếu' },
      { value: 'DRIVER_LICENSE', label: 'Bằng lái' },
    ]);
    expect(DOCUMENT_TYPE_LABELS).toEqual({ CCCD: 'CCCD', PASSPORT: 'Hộ chiếu', DRIVER_LICENSE: 'Bằng lái' });
    expect(labelForDocumentType('PASSPORT')).toBe('Hộ chiếu');
  });
});

describe('vehicle vocabulary', () => {
  it.each(VEHICLE_TABLE)('%s -> %s', (status, label) => {
    expect(labelForVehicleStatus(status)).toBe(label);
    expect(VEHICLE_STATUS_LABELS[status]).toBe(label);
    expect(resolveStatus('vehicle', status)).toEqual({ label, tone: 'neutral' });
  });

  it('owns exactly the six vehicle labels (no invented RENTED/STOLEN rows)', () => {
    expect(Object.keys(VEHICLE_STATUS_LABELS)).toEqual(VEHICLE_TABLE.map(([s]) => s));
  });
});

describe('unknown-status fallbacks (the old per-page inline fallbacks)', () => {
  const helpers = [
    ['rental', labelForRentalStatus, toneForRentalStatus],
    ['walletTransaction', labelForWalletTransactionStatus, toneForWalletTransactionStatus],
    ['ticket', labelForTicketStatus, toneForTicketStatus],
    ['document', labelForDocumentStatus, toneForDocumentStatus],
  ];

  it.each(helpers)('%s: raw label, neutral tone', (domain, labelFor, toneFor) => {
    expect(labelFor('SOME_FUTURE_STATUS')).toBe('SOME_FUTURE_STATUS');
    expect(toneFor('SOME_FUTURE_STATUS')).toBe('neutral');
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

describe('re-export seams keep existing importers on the same data', () => {
  it('rentalLifecycle re-exports the canonical rental maps/helpers by identity', () => {
    expect(RENTAL_LABELS_VIA_LIFECYCLE).toBe(RENTAL_STATUS_LABELS);
    expect(RENTAL_TONE_VIA_LIFECYCLE).toBe(RENTAL_STATUS_TONE);
    expect(lifecycleLabel).toBe(labelForRentalStatus);
    expect(lifecycleLabel('RETURN_PENDING')).toBe('Chờ nhân viên tiếp nhận');
  });

  it('stationCatalog re-exports the canonical vehicle map/helpers by identity', () => {
    expect(VEHICLE_LABELS_VIA_CATALOG).toBe(VEHICLE_STATUS_LABELS);
    expect(catalogVehicleLabel).toBe(labelForVehicleStatus);
  });
});

describe('StatusBadge delegates to the vocabulary per domain', () => {
  afterEach(() => cleanup());

  it('defaults to rental for existing callers', () => {
    const { container } = render(<StatusBadge status="IN_RENT" />);
    const badge = container.querySelector('.customer-status-badge');
    expect(badge.className).toContain('tone-info');
    expect(screen.getByText('Đang thuê')).toBeTruthy();
  });

  it.each([
    ['walletTransaction', 'SUCCESS', 'tone-success', 'Thành công'],
    ['walletTransaction', 'PENDING', 'tone-warning', 'Đang xử lý'],
    ['ticket', 'OPEN', 'tone-warning', 'Mở'],
    ['ticket', 'IN_PROGRESS', 'tone-info', 'Đang xử lý'],
    ['document', 'VERIFIED', 'tone-success', 'Đã xác minh'],
    ['document', 'REJECTED', 'tone-danger', 'Bị từ chối'],
    ['ticket', 'WHATEVER', 'tone-neutral', 'WHATEVER'],
  ])('%s %s -> %s %s', (domain, status, toneClass, label) => {
    const { container } = render(<StatusBadge domain={domain} status={status} />);
    const badge = container.querySelector('.customer-status-badge');
    expect(badge.className).toContain(toneClass);
    expect(screen.getByText(label)).toBeTruthy();
    cleanup();
  });
});
