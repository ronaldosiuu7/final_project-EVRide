import { formatMoney } from './format.js';

// Billing derivation: the single pure home for fare maths that mirrors the
// server quote in backend rentals.py `_quote_financials` — first-30-minutes
// flat fee + ceil(extra minutes) x per-minute price, minus voucher/discount —
// against each caller's pricing snapshot shape.
//
// Display-only semantics (preserved from every predecessor): these estimates
// are unverified at settlement. Real settlement is always quoted by the
// server at return time; nothing here charges, reserves, or decides a total.
//
// Callers normalise their snapshot before/around these helpers: strict
// adapters null-out on missing amounts, lenient display adapters zero-fill,
// elapsed-seconds adapters round extra minutes up, whole-minutes adapters
// pass an already-whole minute count. The fare formula itself lives once,
// in deriveFare.

export const FIRST_BLOCK_MINUTES = 30;
export const FIRST_BLOCK_SECONDS = FIRST_BLOCK_MINUTES * 60;

function money(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function moneyOrZero(value) {
  return money(value) ?? 0;
}

// Extra minutes beyond the first block from elapsed seconds, rounded up
// (the server's ceil rule).
export function extraMinutesFromElapsedSeconds(elapsedSeconds) {
  return Math.ceil(Math.max(0, elapsedSeconds - FIRST_BLOCK_SECONDS) / 60);
}

// Extra minutes beyond the first block from a whole-minutes duration.
// No rounding: whole-minutes callers pass a count that is already whole.
export function extraMinutesFromMinutes(minutes) {
  return Math.max(0, Number(minutes || 0) - FIRST_BLOCK_MINUTES);
}

// The one fare formula: gross = baseFare + extraMinutes x extraMinutePrice.
// Inputs must already be normalised numbers (see adapters below).
export function deriveFare({ baseFare, extraMinutePrice, extraMinutes }) {
  const extraFee = extraMinutes * extraMinutePrice;
  return { baseFare, extraMinutes, extraFee, grossFare: baseFare + extraFee };
}

// Live-trip fare estimate against the locked pricing snapshot — it stays an
// estimate until the return quote. Strict: any missing/invalid amount (or
// a negative/non-finite elapsed) yields null instead of a guess. Pricing
// amounts are coerced with Number(); elapsedSeconds is not coerced, exactly
// as before.
export function estimateFareVnd({ first30MinutesPrice, extraMinutePrice } = {}, elapsedSeconds) {
  const first = Number(first30MinutesPrice);
  const extra = Number(extraMinutePrice);
  if (!Number.isFinite(first) || !Number.isFinite(extra) || !Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) return null;
  const { grossFare } = deriveFare({
    baseFare: first,
    extraMinutePrice: extra,
    extraMinutes: extraMinutesFromElapsedSeconds(elapsedSeconds),
  });
  return Math.round(grossFare);
}

// Lenient whole-minutes fare estimate for display panels: missing/invalid
// prices count as 0 so panels degrade to dashes/zero instead of NaN.
// Unrounded, exactly as the vehicle-pricing adapter always was.
export function deriveFareEstimate({ first30MinutesPrice, extraMinutePrice, depositAmount, minutes } = {}) {
  const base = moneyOrZero(first30MinutesPrice);
  const extraMinutes = extraMinutesFromMinutes(minutes);
  const { extraFee, grossFare } = deriveFare({
    baseFare: base,
    extraMinutePrice: moneyOrZero(extraMinutePrice),
    extraMinutes,
  });
  return {
    base,
    extraMinutes,
    extraCost: extraFee,
    rentalTotal: grossFare,
    deposit: moneyOrZero(depositAmount),
  };
}

// Minimum wallet balance the server requires before a hold (and pickup):
// deposit plus the first-30-minutes block. Null when either amount is
// missing/invalid, so callers can hide the hint instead of guessing.
export function deriveRequiredBalance({ depositAmount, first30MinutesPrice } = {}) {
  const deposit = money(depositAmount);
  const firstBlock = money(first30MinutesPrice);
  if (deposit == null || firstBlock == null) return null;
  return Math.round((deposit + firstBlock) * 100) / 100;
}

// Invoice lines derived from a rental's pricing snapshot so every line is
// derived, never invented. Discount is whatever the server-charged total
// implies (gross - total, floored at 0, whole dong); when the snapshot or
// total is not computable the lines are null and only total is carried.
export function buildInvoiceBreakdown(rental) {
  if (!rental) return null;
  const first30 = Number(rental.first_30_minutes_price_snapshot);
  const extraPerMin = Number(rental.extra_minute_price_snapshot);
  const elapsed = Number(rental.elapsed_seconds);
  const total = Number(rental.total_price);
  const computable = [first30, extraPerMin, elapsed, total].every(Number.isFinite);
  if (!computable) return { baseFare: null, extraMinutes: null, extraFee: null, discount: null, total };
  const { extraMinutes, extraFee, grossFare } = deriveFare({
    baseFare: first30,
    extraMinutePrice: extraPerMin,
    extraMinutes: extraMinutesFromElapsedSeconds(elapsed),
  });
  const discount = Math.max(0, Math.round(grossFare - total));
  return { baseFare: first30, extraMinutes, extraFee, discount, total };
}

const QUOTE_LINE_ITEMS = [
  ['rental_fee', 'Phí thuê', 'charge'],
  ['discount_amount', 'Giảm giá', 'discount'],
  ['deposit_held', 'Tiền cọc đã giữ', 'deposit'],
  ['deposit_applied', 'Cọc cấn trừ', 'deposit'],
  ['additional_payment', 'Tiền thu thêm', 'payment'],
  ['deposit_refund', 'Hoàn cọc', 'refund'],
  ['total_amount', 'Tổng cần thanh toán', 'total'],
];

// Ordered quote line items with raw amounts; presentation (money formatting,
// elapsed-time suffix) stays with the caller. Meta fields such as
// quote_expires_at / elapsed_seconds are not line items.
export function buildQuoteBreakdown(quote) {
  if (!quote) return [];
  return QUOTE_LINE_ITEMS.map(([key, label, kind]) => ({ key, label, amount: quote[key], kind }));
}

// Promotion discount summary shared by the wallet and overview surfaces
// (previously copy-pasted into both pages).
export function promoDiscountLabel(promo) {
  if (!promo) return '';
  return promo.discount_type === 'PERCENTAGE'
    ? `Giảm ${Number(promo.discount_value)}%`
    : `Giảm ${formatMoney(promo.discount_value)}`;
}
