import { describe, expect, it } from 'vitest';
import { estimateFare, requiredBalanceForVehicle } from './vehiclePricing.js';

const vehicle = {
  first_30_minutes_price: '20000.00',
  extra_minute_price: '1000.00',
  deposit_amount: '3000000.00',
};

describe('estimateFare', () => {
  it('charges the base price for the first 30 minutes', () => {
    expect(estimateFare(vehicle, 30)).toEqual({
      base: 20000, extraMinutes: 0, extraCost: 0, rentalTotal: 20000, deposit: 3000000,
    });
    expect(estimateFare(vehicle, 10).rentalTotal).toBe(20000);
  });

  it('adds extra minutes beyond 30 at the per-minute price', () => {
    const fare = estimateFare(vehicle, 60);
    expect(fare.extraMinutes).toBe(30);
    expect(fare.extraCost).toBe(30000);
    expect(fare.rentalTotal).toBe(50000);
  });

  it('treats missing or invalid prices as zero for display estimates', () => {
    expect(estimateFare(null, 60).rentalTotal).toBe(0);
    expect(estimateFare({ first_30_minutes_price: 'x' }, undefined).base).toBe(0);
  });
});

describe('requiredBalanceForVehicle', () => {
  it('is deposit plus the first-30-minutes block, matching the backend reserve rule', () => {
    expect(requiredBalanceForVehicle(vehicle)).toBe(3020000);
  });

  it('returns null when the vehicle or either amount is missing', () => {
    expect(requiredBalanceForVehicle(null)).toBeNull();
    expect(requiredBalanceForVehicle({ deposit_amount: '3000000.00' })).toBeNull();
    expect(requiredBalanceForVehicle({ first_30_minutes_price: '20000.00' })).toBeNull();
    expect(requiredBalanceForVehicle({ deposit_amount: 'x', first_30_minutes_price: '20000.00' })).toBeNull();
  });
});
