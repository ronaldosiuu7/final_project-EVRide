import { describe, expect, it } from 'vitest';
import { formatMoney } from './format.js';
import {
  buildInvoiceBreakdown,
  buildQuoteBreakdown,
  deriveFare,
  deriveFareEstimate,
  deriveRequiredBalance,
  estimateFareVnd,
  extraMinutesFromElapsedSeconds,
  extraMinutesFromMinutes,
  promoDiscountLabel,
} from './billing.js';

// Characterisation tests: expectations copied from the pre-collapse
// rentalLifecycle.test.js / vehiclePricing.test.js suites and the former
// HistoryPage.invoice derivation, pinning behaviour that must not drift
// when the three copies became this one module. Divergent legacy semantics
// (strict-null vs zero-fill, ceil-seconds vs whole-minutes, rounded vs
// unrounded) are pinned deliberately — unifying them is out of scope.

describe('deriveFare (the single fare formula)', () => {
  it('is baseFare plus extraMinutes × per-minute price', () => {
    expect(deriveFare({ baseFare: 30000, extraMinutePrice: 1000, extraMinutes: 2 })).toEqual({
      baseFare: 30000, extraMinutes: 2, extraFee: 2000, grossFare: 32000,
    });
    expect(deriveFare({ baseFare: 20000, extraMinutePrice: 1000, extraMinutes: 0 }).grossFare).toBe(20000);
  });
});

describe('duration normalisation', () => {
  it('rounds extra minutes up from elapsed seconds beyond the first 30 minutes', () => {
    expect(extraMinutesFromElapsedSeconds(0)).toBe(0);
    expect(extraMinutesFromElapsedSeconds(1800)).toBe(0);
    expect(extraMinutesFromElapsedSeconds(1801)).toBe(1);
    expect(extraMinutesFromElapsedSeconds(1860)).toBe(1);
    expect(extraMinutesFromElapsedSeconds(1861)).toBe(2);
  });

  it('takes whole-minutes counts raw beyond 30, with missing minutes as 0', () => {
    expect(extraMinutesFromMinutes(10)).toBe(0);
    expect(extraMinutesFromMinutes(30)).toBe(0);
    expect(extraMinutesFromMinutes(60)).toBe(30);
    expect(extraMinutesFromMinutes(undefined)).toBe(0);
    // Legacy vehiclePricing path never ceiled: a fractional count stays fractional.
    expect(extraMinutesFromMinutes(45.5)).toBe(15.5);
  });
});

describe('estimateFareVnd (strict live-trip estimate)', () => {
  const pricing = { first30MinutesPrice: '30000.00', extraMinutePrice: '1000.00' };

  it('matches the server quote: flat 30 min, extra minutes rounded up', () => {
    expect(estimateFareVnd(pricing, 0)).toBe(30000);
    expect(estimateFareVnd(pricing, 1800)).toBe(30000);
    expect(estimateFareVnd(pricing, 1801)).toBe(31000);
    expect(estimateFareVnd(pricing, 1860)).toBe(31000);
    expect(estimateFareVnd(pricing, 1861)).toBe(32000);
  });

  it('returns null for missing/invalid pricing or elapsed input', () => {
    expect(estimateFareVnd({}, 600)).toBeNull();
    expect(estimateFareVnd(pricing, -5)).toBeNull();
    expect(estimateFareVnd(pricing, undefined)).toBeNull();
    expect(estimateFareVnd({ first30MinutesPrice: 'x', extraMinutePrice: 1000 }, 600)).toBeNull();
    // Elapsed was never coerced: a numeric string is not a finite number.
    expect(estimateFareVnd(pricing, '600')).toBeNull();
  });

  it('rounds the total to whole dong', () => {
    expect(estimateFareVnd({ first30MinutesPrice: '100.4', extraMinutePrice: '0.4' }, 1801)).toBe(101);
  });
});

describe('deriveFareEstimate (lenient whole-minutes estimate)', () => {
  const snapshot = {
    first30MinutesPrice: '20000.00',
    extraMinutePrice: '1000.00',
    depositAmount: '3000000.00',
  };

  it('charges the base price for the first 30 minutes', () => {
    expect(deriveFareEstimate({ ...snapshot, minutes: 30 })).toEqual({
      base: 20000, extraMinutes: 0, extraCost: 0, rentalTotal: 20000, deposit: 3000000,
    });
    expect(deriveFareEstimate({ ...snapshot, minutes: 10 }).rentalTotal).toBe(20000);
  });

  it('adds extra minutes beyond 30 at the per-minute price, unrounded', () => {
    const fare = deriveFareEstimate({ ...snapshot, minutes: 60 });
    expect(fare.extraMinutes).toBe(30);
    expect(fare.extraCost).toBe(30000);
    expect(fare.rentalTotal).toBe(50000);
    expect(deriveFareEstimate({ ...snapshot, minutes: 45.5 }).rentalTotal).toBe(35500);
  });

  it('treats missing or invalid prices as zero for display estimates', () => {
    expect(deriveFareEstimate({ minutes: 60 }).rentalTotal).toBe(0);
    expect(deriveFareEstimate({ first30MinutesPrice: 'x' }).base).toBe(0);
    expect(deriveFareEstimate().deposit).toBe(0);
  });
});

describe('deriveRequiredBalance', () => {
  it('is deposit plus the first-30-minutes block, matching the backend reserve rule', () => {
    expect(deriveRequiredBalance({ depositAmount: '3000000.00', first30MinutesPrice: '20000.00' })).toBe(3020000);
  });

  it('returns null when either amount is missing or invalid', () => {
    expect(deriveRequiredBalance()).toBeNull();
    expect(deriveRequiredBalance({ depositAmount: '3000000.00' })).toBeNull();
    expect(deriveRequiredBalance({ first30MinutesPrice: '20000.00' })).toBeNull();
    expect(deriveRequiredBalance({ depositAmount: 'x', first30MinutesPrice: '20000.00' })).toBeNull();
  });

  it('rounds to cents, and coerces a null amount to 0 as before', () => {
    expect(deriveRequiredBalance({ depositAmount: '0.005', first30MinutesPrice: 0 })).toBe(0.01);
    expect(deriveRequiredBalance({ depositAmount: null, first30MinutesPrice: '20000.00' })).toBe(20000);
  });
});

describe('buildInvoiceBreakdown', () => {
  const rental = {
    first_30_minutes_price_snapshot: '30000.00',
    extra_minute_price_snapshot: '1000.00',
    elapsed_seconds: 3661,
    total_price: '57000.00',
  };

  it('derives base, ceil-rounded extra fee, and the implied voucher discount', () => {
    // 3661s -> ceil(1861/60) = 32 extra minutes -> gross 62000, total 57000.
    expect(buildInvoiceBreakdown(rental)).toEqual({
      baseFare: 30000, extraMinutes: 32, extraFee: 32000, discount: 5000, total: 57000,
    });
  });

  it('charges no extra fee within the first 30 minutes and floors discount at 0', () => {
    const within = { ...rental, elapsed_seconds: 600, total_price: 30000 };
    expect(buildInvoiceBreakdown(within)).toEqual({
      baseFare: 30000, extraMinutes: 0, extraFee: 0, discount: 0, total: 30000,
    });
    const overTotal = { ...rental, elapsed_seconds: 600, total_price: 45000 };
    expect(buildInvoiceBreakdown(overTotal).discount).toBe(0);
  });

  it('nulls the lines (carrying only total) when the snapshot is not computable', () => {
    const broken = buildInvoiceBreakdown({ total_price: '57000.00' });
    expect(broken).toEqual({ baseFare: null, extraMinutes: null, extraFee: null, discount: null, total: 57000 });
    expect(buildInvoiceBreakdown({}).total).toBeNaN();
  });

  it('returns null without a rental', () => {
    expect(buildInvoiceBreakdown(null)).toBeNull();
    expect(buildInvoiceBreakdown(undefined)).toBeNull();
  });
});

describe('buildQuoteBreakdown', () => {
  it('returns the seven line items in render order with raw amounts', () => {
    const quote = {
      rental_fee: 50000,
      discount_amount: 5000,
      deposit_held: 200000,
      deposit_applied: 0,
      additional_payment: 45000,
      deposit_refund: 200000,
      total_amount: 45000,
      elapsed_seconds: 3661,
      quote_expires_at: '2026-12-10T10:05:00.000Z',
    };
    expect(buildQuoteBreakdown(quote)).toEqual([
      { key: 'rental_fee', label: 'Phí thuê', amount: 50000, kind: 'charge' },
      { key: 'discount_amount', label: 'Giảm giá', amount: 5000, kind: 'discount' },
      { key: 'deposit_held', label: 'Tiền cọc đã giữ', amount: 200000, kind: 'deposit' },
      { key: 'deposit_applied', label: 'Cọc cấn trừ', amount: 0, kind: 'deposit' },
      { key: 'additional_payment', label: 'Tiền thu thêm', amount: 45000, kind: 'payment' },
      { key: 'deposit_refund', label: 'Hoàn cọc', amount: 200000, kind: 'refund' },
      { key: 'total_amount', label: 'Tổng cần thanh toán', amount: 45000, kind: 'total' },
    ]);
  });

  it('keeps all seven items when fields are missing, and returns [] without a quote', () => {
    const items = buildQuoteBreakdown({ total_amount: 1 });
    expect(items).toHaveLength(7);
    expect(items[0].amount).toBeUndefined();
    expect(buildQuoteBreakdown(null)).toEqual([]);
    expect(buildQuoteBreakdown(undefined)).toEqual([]);
  });
});

describe('promoDiscountLabel', () => {
  it('formats percentage and fixed-amount promos, empty without a promo', () => {
    expect(promoDiscountLabel(null)).toBe('');
    expect(promoDiscountLabel({ discount_type: 'PERCENTAGE', discount_value: '15' })).toBe('Giảm 15%');
    expect(promoDiscountLabel({ discount_type: 'FIXED_AMOUNT', discount_value: 20000 }))
      .toBe(`Giảm ${formatMoney(20000)}`);
  });
});
