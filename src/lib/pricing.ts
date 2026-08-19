import { applyBps } from './money';
import type { CouponType } from './types';

/**
 * The pricing engine. Pure and synchronous: the same function prices the live
 * quote the customer sees, the amount sent to Stripe, and the totals written to
 * the order row. Having one implementation is what keeps those three in step.
 *
 * Removing ingredients never changes the price — there is no modifier pricing
 * anywhere in this file, by design.
 */

export interface PricingCoupon {
  id: string;
  code: string;
  type: CouponType;
  value: number;
  min_subtotal_cents: number;
}

export interface PricingInput {
  signatureQuantity: number;
  signatureUnitPriceCents: number;
  drinkLines: { unitPriceCents: number; quantity: number }[];

  deliveryFeeCents: number;
  freeDeliveryOverCents: number; // 0 disables
  minSubtotalCents: number;

  taxRateBps: number;

  /** Either a preset percentage or an explicit custom amount, not both. */
  tipBps?: number | null;
  tipCents?: number | null;

  coupon?: PricingCoupon | null;
}

export interface PricingResult {
  subtotalCents: number;
  discountCents: number;
  deliveryFeeCents: number;
  taxRateBps: number;
  taxCents: number;
  tipCents: number;
  totalCents: number;
  /** True when the subtotal has not yet reached the minimum for this zone. */
  belowMinimum: boolean;
  minSubtotalCents: number;
  amountToMinimumCents: number;
  /** Set when a coupon was supplied but could not be applied to these numbers. */
  couponRejectedReason: string | null;
  appliedCouponCode: string | null;
  freeDeliveryApplied: boolean;
}

export function priceOrder(input: PricingInput): PricingResult {
  const signatureSubtotal =
    Math.max(0, input.signatureQuantity) * input.signatureUnitPriceCents;
  const drinkSubtotal = input.drinkLines.reduce(
    (sum, line) => sum + Math.max(0, line.quantity) * line.unitPriceCents,
    0,
  );
  const subtotalCents = signatureSubtotal + drinkSubtotal;

  const belowMinimum = subtotalCents < input.minSubtotalCents;

  let discountCents = 0;
  let couponRejectedReason: string | null = null;
  let appliedCouponCode: string | null = null;
  let couponFreesDelivery = false;

  const coupon = input.coupon;
  if (coupon) {
    if (subtotalCents < coupon.min_subtotal_cents) {
      couponRejectedReason = `This code needs a subtotal of at least $${(
        coupon.min_subtotal_cents / 100
      ).toFixed(2)}.`;
    } else {
      appliedCouponCode = coupon.code;
      switch (coupon.type) {
        case 'free_item': {
          const comped = Math.min(Math.max(1, coupon.value), input.signatureQuantity);
          discountCents = comped * input.signatureUnitPriceCents;
          if (comped === 0) {
            appliedCouponCode = null;
            couponRejectedReason = 'Add an item to use this code.';
          }
          break;
        }
        case 'percent_off':
          discountCents = applyBps(subtotalCents, coupon.value);
          break;
        case 'dollar_off':
          discountCents = Math.min(coupon.value, subtotalCents);
          break;
        case 'free_delivery':
          couponFreesDelivery = true;
          break;
      }
    }
  }

  discountCents = Math.min(discountCents, subtotalCents);

  const qualifiesForFreeDelivery =
    input.freeDeliveryOverCents > 0 && subtotalCents >= input.freeDeliveryOverCents;
  const freeDeliveryApplied = couponFreesDelivery || qualifiesForFreeDelivery;
  const deliveryFeeCents = freeDeliveryApplied ? 0 : Math.max(0, input.deliveryFeeCents);

  // Taxable base excludes the tip, which is never taxable, and is net of
  // discounts. Oregon rate is 0, so in practice this line is hidden.
  const taxableCents = Math.max(0, subtotalCents - discountCents) + deliveryFeeCents;
  const taxCents = applyBps(taxableCents, input.taxRateBps);

  // Tip is calculated on the pre-discount subtotal so a coupon does not quietly
  // cut the driver's tip.
  const tipCents =
    input.tipCents != null
      ? Math.max(0, Math.round(input.tipCents))
      : input.tipBps
        ? applyBps(subtotalCents, input.tipBps)
        : 0;

  const totalCents = Math.max(
    0,
    subtotalCents - discountCents + deliveryFeeCents + taxCents + tipCents,
  );

  return {
    subtotalCents,
    discountCents,
    deliveryFeeCents,
    taxRateBps: input.taxRateBps,
    taxCents,
    tipCents,
    totalCents,
    belowMinimum,
    minSubtotalCents: input.minSubtotalCents,
    amountToMinimumCents: Math.max(0, input.minSubtotalCents - subtotalCents),
    couponRejectedReason,
    appliedCouponCode,
    freeDeliveryApplied,
  };
}
