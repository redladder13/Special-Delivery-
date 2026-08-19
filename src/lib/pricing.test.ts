import { describe, expect, it } from 'vitest';
import { priceOrder, type PricingInput } from './pricing';

const base: PricingInput = {
  signatureQuantity: 3,
  signatureUnitPriceCents: 500,
  drinkLines: [],
  deliveryFeeCents: 399,
  freeDeliveryOverCents: 0,
  minSubtotalCents: 1500,
  taxRateBps: 0,
};

describe('priceOrder', () => {
  it('prices the signature item at a flat rate regardless of removals', () => {
    const r = priceOrder(base);
    expect(r.subtotalCents).toBe(1500);
    expect(r.deliveryFeeCents).toBe(399);
    expect(r.totalCents).toBe(1899);
    expect(r.belowMinimum).toBe(false);
  });

  it('adds drinks at their own unit price', () => {
    const r = priceOrder({
      ...base,
      drinkLines: [{ unitPriceCents: 200, quantity: 2 }, { unitPriceCents: 150, quantity: 1 }],
    });
    expect(r.subtotalCents).toBe(1500 + 400 + 150);
  });

  it('flags a subtotal under the zone minimum and reports the shortfall', () => {
    const r = priceOrder({ ...base, signatureQuantity: 2 });
    expect(r.belowMinimum).toBe(true);
    expect(r.amountToMinimumCents).toBe(500);
  });

  it('omits tax entirely at a 0% rate (Oregon)', () => {
    expect(priceOrder(base).taxCents).toBe(0);
  });

  it('applies a configured tax rate to the discounted subtotal plus delivery', () => {
    const r = priceOrder({ ...base, taxRateBps: 800 });
    expect(r.taxCents).toBe(Math.round((1500 + 399) * 0.08));
  });

  it('comps whole items for a free_item coupon, capped at the quantity ordered', () => {
    const r = priceOrder({
      ...base,
      signatureQuantity: 3,
      coupon: { id: 'c', code: 'FREE', type: 'free_item', value: 5, min_subtotal_cents: 0 },
    });
    expect(r.discountCents).toBe(1500);
    expect(r.totalCents).toBe(399);
  });

  it('never discounts below zero', () => {
    const r = priceOrder({
      ...base,
      coupon: { id: 'c', code: 'BIG', type: 'dollar_off', value: 999_99, min_subtotal_cents: 0 },
    });
    expect(r.discountCents).toBe(1500);
    expect(r.totalCents).toBe(399);
  });

  it('rejects a coupon whose minimum is not met, without discounting', () => {
    const r = priceOrder({
      ...base,
      coupon: { id: 'c', code: 'BIG', type: 'dollar_off', value: 500, min_subtotal_cents: 5000 },
    });
    expect(r.discountCents).toBe(0);
    expect(r.appliedCouponCode).toBeNull();
    expect(r.couponRejectedReason).toContain('50.00');
  });

  it('zeroes the delivery fee for a free_delivery coupon', () => {
    const r = priceOrder({
      ...base,
      coupon: { id: 'c', code: 'SHIP', type: 'free_delivery', value: 0, min_subtotal_cents: 0 },
    });
    expect(r.deliveryFeeCents).toBe(0);
    expect(r.freeDeliveryApplied).toBe(true);
    expect(r.totalCents).toBe(1500);
  });

  it('zeroes the delivery fee once the free-delivery threshold is reached', () => {
    const r = priceOrder({ ...base, signatureQuantity: 6, freeDeliveryOverCents: 2500 });
    expect(r.deliveryFeeCents).toBe(0);
  });

  it('calculates a percentage tip on the pre-discount subtotal', () => {
    const r = priceOrder({
      ...base,
      tipBps: 2000,
      coupon: { id: 'c', code: 'FREE', type: 'free_item', value: 1, min_subtotal_cents: 0 },
    });
    expect(r.tipCents).toBe(300); // 20% of 1500, not of 1000
    expect(r.totalCents).toBe(1500 - 500 + 399 + 300);
  });

  it('prefers an explicit custom tip over a preset', () => {
    expect(priceOrder({ ...base, tipBps: 2000, tipCents: 111 }).tipCents).toBe(111);
  });
});
