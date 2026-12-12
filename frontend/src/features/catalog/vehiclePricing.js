// Thin vehicle-shape adapters over the billing derivations in
// customer/billing.js (the single fare formula):
// - fare = first_30_minutes_price + minutes beyond 30 x extra_minute_price
// - required wallet balance to reserve = deposit_amount + first_30_minutes_price
// Real settlement is always quoted by the server at return time; these
// helpers only power display estimates and the pre-reserve balance hint.
import { deriveFareEstimate, deriveRequiredBalance } from '../customer/billing.js';

// Sample fare estimate for a whole number of minutes. Missing prices
// count as 0 so display panels degrade to dashes/zero instead of NaN.
export function estimateFare(vehicle, minutes) {
  return deriveFareEstimate({
    first30MinutesPrice: vehicle?.first_30_minutes_price,
    extraMinutePrice: vehicle?.extra_minute_price,
    depositAmount: vehicle?.deposit_amount,
    minutes,
  });
}

// Minimum wallet balance the server requires before a hold (and pickup):
// deposit plus the first-30-minutes block. Null when the vehicle payload
// lacks either amount, so callers can hide the hint instead of guessing.
export function requiredBalanceForVehicle(vehicle) {
  return deriveRequiredBalance({
    depositAmount: vehicle?.deposit_amount,
    first30MinutesPrice: vehicle?.first_30_minutes_price,
  });
}
