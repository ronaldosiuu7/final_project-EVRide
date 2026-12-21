import { describe, expect, it } from 'vitest';
import {
  collectFinanceErrors,
  getIncidentDepositHeld,
} from './incidentFinanceDisplay';

describe('incidentFinanceDisplay', () => {
  it('getIncidentDepositHeld returns null when financeSummary is absent (never falls back to rental.deposit_held)', () => {
    expect(getIncidentDepositHeld({ financeSummary: null })).toBeNull();
    expect(getIncidentDepositHeld({ financeSummary: undefined })).toBeNull();
    expect(getIncidentDepositHeld({ financeSummary: {} })).toBeNull();
    expect(
      getIncidentDepositHeld({ financeSummary: { deposit_remaining_held: '100000.00' } })
    ).toBe('100000.00');
    expect(
      getIncidentDepositHeld({ financeSummary: { deposit_remaining_held: '0.00' } })
    ).toBe('0.00');
  });

  it('collectFinanceErrors returns labelled errors for both rentPreview and financeSummary', () => {
    expect(collectFinanceErrors({ rentPreviewError: null, financeError: null })).toEqual([]);
    const e1 = { code: 'UNSUPPORTED_PRICING_SNAPSHOT' };
    const e2 = { code: 'DEPOSIT_HELD_MISMATCH' };
    expect(collectFinanceErrors({ rentPreviewError: e1, financeError: e2 })).toEqual([
      { label: 'Tạm tính tiền thuê', error: e1 },
      { label: 'Tổng hợp tài chính', error: e2 },
    ]);
    expect(collectFinanceErrors({ rentPreviewError: null, financeError: e2 })).toEqual([
      { label: 'Tổng hợp tài chính', error: e2 },
    ]);
  });
});
