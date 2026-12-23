/**
 * Which Stripe keys count as configured.
 *
 * Stripe's current dashboard no longer hands out classic `sk_live_` secret
 * keys for new accounts: Developers → API keys → Create secret key →
 * "I'm building my own integration" → Full access creates an `rk_live_`
 * (restricted) key with full-access permissions. That key works with the
 * Stripe SDK exactly like a classic secret key for what this app does
 * (Checkout Sessions, Customers, refunds, webhook verification is separate),
 * so production accepts either live prefix.
 *
 * Test keys (`sk_test_` / `rk_test_`) are still refused in production: they
 * charge nothing real, and an order marked paid against a test charge is
 * food given away.
 */
export function isLiveStripeKey(key: string): boolean {
  return key.startsWith('sk_live_') || key.startsWith('rk_live_');
}

export function stripeKeyUsable(key: string | undefined, nodeEnv: string | undefined): boolean {
  if (!key) return false;
  if (nodeEnv === 'production' && !isLiveStripeKey(key)) return false;
  return true;
}
