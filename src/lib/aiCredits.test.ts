import { describe, expect, it } from 'vitest';
import { creditBalance, creditsFromCheckoutMetadata, splitCreditSpend } from './aiCredits';

describe('splitCreditSpend (bought credits are spent first)', () => {
  it('takes everything from bought credits when there are enough', () => {
    expect(splitCreditSpend(50, 5)).toEqual({ fromPurchased: 5, fromMonthly: 0 });
  });
  it('charges the rest to the monthly allowance when bought credits run out mid-spend', () => {
    // Before the fix, a 5-credit run with 2 bought credits left cost 2 credits in total
    expect(splitCreditSpend(2, 5)).toEqual({ fromPurchased: 2, fromMonthly: 3 });
  });
  it('uses the monthly allowance when nothing was bought', () => {
    expect(splitCreditSpend(0, 3)).toEqual({ fromPurchased: 0, fromMonthly: 3 });
  });
});

describe('creditsFromCheckoutMetadata', () => {
  it('reads the pack size Stripe sends back', () => {
    expect(creditsFromCheckoutMetadata('150')).toBe(150);
    expect(creditsFromCheckoutMetadata(50)).toBe(50);
  });
  it('rejects anything that isn’t a positive whole number', () => {
    for (const bad of [undefined, null, '', '0', '-5', '12.5', '50abc', 'abc']) {
      expect(creditsFromCheckoutMetadata(bad), String(bad)).toBeNull();
    }
  });
});

describe('creditBalance', () => {
  it('adds bought credits to what is left of the month', () => {
    expect(creditBalance({ maxMonthly: 100, usedThisMonth: 30, purchased: 150 })).toEqual({
      unlimited: false,
      monthlyAllowance: 100,
      monthlyRemaining: 70,
      purchased: 150,
      total: 220,
    });
  });
  it('never shows a negative monthly balance', () => {
    expect(creditBalance({ maxMonthly: 10, usedThisMonth: 14, purchased: 0 }).total).toBe(0);
  });
  it('treats -1 as unlimited', () => {
    expect(creditBalance({ maxMonthly: -1, usedThisMonth: 500, purchased: 20 }).unlimited).toBe(true);
  });
});
