// Frontend mirror of the server pricing policy (backend rentals.py):
// - fare = first_30_minutes_price + minutes beyond 30 x extra_minute_price
// - required wallet balance to reserve = deposit_amount + first_30_minutes_price
// Real settlement is always quoted by the server at return time; these
// helpers only power display estimates and the pre-reserve balance hint.

function money(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function moneyOrZero(value) {
  return money(value) ?? 0;
}

// Sample fare estimate for a whole number of minutes. Missing prices
// count as 0 so display panels degrade to dashes/zero instead of NaN.
export function estimateFare(vehicle, minutes) {
  const base = moneyOrZero(vehicle?.first_30_minutes_price);
  const extraMinutes = Math.max(0, Number(minutes || 0) - 30);
  const extraCost = extraMinutes * moneyOrZero(vehicle?.extra_minute_price);
  return {
    base,
    extraMinutes,
    extraCost,
    rentalTotal: base + extraCost,
    deposit: moneyOrZero(vehicle?.deposit_amount),
  };
}

// Minimum wallet balance the server requires before a hold (and pickup):
// deposit plus the first-30-minutes block. Null when the vehicle payload
// lacks either amount, so callers can hide the hint instead of guessing.
export function requiredBalanceForVehicle(vehicle) {
  const deposit = money(vehicle?.deposit_amount);
  const firstBlock = money(vehicle?.first_30_minutes_price);
  if (deposit == null || firstBlock == null) return null;
  return Math.round((deposit + firstBlock) * 100) / 100;
}
