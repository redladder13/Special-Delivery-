import { describe, expect, it } from 'vitest';
import { isLiveStripeKey, stripeKeyUsable } from './stripe-keys';

describe('isLiveStripeKey', () => {
  it('accepts classic live secret keys', () => {
    expect(isLiveStripeKey('sk_live_abc123')).toBe(true);
  });

  it('accepts full-access restricted live keys (what new Stripe accounts get)', () => {
    expect(isLiveStripeKey('rk_live_abc123')).toBe(true);
  });

  it('rejects test keys of either kind', () => {
    expect(isLiveStripeKey('sk_test_abc123')).toBe(false);
    expect(isLiveStripeKey('rk_test_abc123')).toBe(false);
  });

  it('rejects publishable and garbage keys', () => {
    expect(isLiveStripeKey('pk_live_abc123')).toBe(false);
    expect(isLiveStripeKey('')).toBe(false);
    expect(isLiveStripeKey('sk_live')).toBe(false);
  });
});

describe('stripeKeyUsable', () => {
  it('production accepts sk_live_ and rk_live_', () => {
    expect(stripeKeyUsable('sk_live_abc', 'production')).toBe(true);
    expect(stripeKeyUsable('rk_live_abc', 'production')).toBe(true);
  });

  it('production refuses test keys', () => {
    expect(stripeKeyUsable('sk_test_abc', 'production')).toBe(false);
    expect(stripeKeyUsable('rk_test_abc', 'production')).toBe(false);
  });

  it('development accepts test keys', () => {
    expect(stripeKeyUsable('sk_test_abc', 'development')).toBe(true);
    expect(stripeKeyUsable('rk_test_abc', 'development')).toBe(true);
  });

  it('missing key is never usable', () => {
    expect(stripeKeyUsable(undefined, 'production')).toBe(false);
    expect(stripeKeyUsable('', 'development')).toBe(false);
  });
});
