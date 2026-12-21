/**
 * AI credit arithmetic, shared by the server (spending, Stripe) and the browser (balances).
 * Browser-safe: no database access here.
 *
 * Two kinds of credit:
 * - Monthly: `subscriptions.max_ai_credits_per_month` (the plan's allowance, -1 = unlimited)
 *   minus `subscriptions.ai_credits_used_this_month`. Resets each billing month, and Stripe
 *   plan updates overwrite the allowance, so nothing bought may ever be stored there.
 * - Bought: `user_profiles.ai_credits_purchased`. Credit packs add to it (once per Stripe
 *   checkout, `apply_ai_credit_purchase`, migrations/043). They never expire and are spent first.
 */

/** How a spend of `creditsUsed` splits between bought credits (first) and the monthly allowance. */
export function splitCreditSpend(
  purchasedAvailable: number,
  creditsUsed: number
): { fromPurchased: number; fromMonthly: number } {
  const used = Math.max(0, creditsUsed);
  const fromPurchased = Math.min(Math.max(0, purchasedAvailable), used);
  return { fromPurchased, fromMonthly: used - fromPurchased };
}

/** The pack size from a credit-pack checkout's metadata, or null if it isn't a positive whole number. */
export function creditsFromCheckoutMetadata(value: unknown): number | null {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^\d+$/.test(text)) return null;
  const credits = Number(text);
  return credits > 0 && Number.isSafeInteger(credits) ? credits : null;
}

export interface CreditBalance {
  unlimited: boolean;
  monthlyAllowance: number;
  monthlyRemaining: number;
  purchased: number;
  /** Monthly remaining + bought (meaningless when unlimited). */
  total: number;
}

/** Everything a credit display needs, from the raw database values. */
export function creditBalance(input: {
  maxMonthly: number | null | undefined;
  usedThisMonth: number | null | undefined;
  purchased: number | null | undefined;
}): CreditBalance {
  const purchased = Math.max(0, input.purchased ?? 0);
  const allowance = input.maxMonthly ?? 0;
  if (allowance === -1) {
    return { unlimited: true, monthlyAllowance: -1, monthlyRemaining: Infinity, purchased, total: Infinity };
  }
  const monthlyRemaining = Math.max(0, allowance - Math.max(0, input.usedThisMonth ?? 0));
  return {
    unlimited: false,
    monthlyAllowance: allowance,
    monthlyRemaining,
    purchased,
    total: monthlyRemaining + purchased,
  };
}
