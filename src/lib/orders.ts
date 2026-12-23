import 'server-only';
import { db, sql, type Db } from './db';
import { getSettings, type Settings } from './settings';
import { getBusinessHours, getDrinks, getIngredients, getZones } from './menu';
import { matchZone, type ZoneMatchReason } from './zone';
import { priceOrder, type PricingResult } from './pricing';
import { evaluateCoupon, findAutoApplyCoupon } from './coupons';
import { evaluateSignupOffer } from './referrals';
import { buildSlots, etaWindow, isOpenAt, nextOpenWindow, slotKey } from './hours';
import type { CartInput, Drink, Ingredient, OrderStatus } from './types';
import { ALLOWED_TRANSITIONS } from './types';

/**
 * The single place order totals, zone rules, hours and pacing are resolved.
 * The quote endpoint, the checkout endpoint and the Stripe amount all call it,
 * so the customer can never be shown one number and charged another.
 */

export interface QuoteAddress {
  city: string;
  postal_code: string;
  lat?: number | null;
  lng?: number | null;
}

export interface ResolveQuoteInput {
  cart: CartInput;
  address?: QuoteAddress | null;
  couponCode?: string | null;
  /** Arrived via /r/CODE or typed in. Drives the new-customer welcome offer. */
  referralCode?: string | null;
  tip?: { tipBps?: number | null; tipCents?: number | null } | null;
  scheduledFor?: string | null;
  customerId?: string | null;
  email?: string | null;
  phone?: string | null;
  now?: Date;
}

export interface QuoteZoneInfo {
  deliverable: boolean;
  zoneId: string | null;
  zoneName: string | null;
  reason: ZoneMatchReason;
  distanceMiles: number | null;
  etaMinutes: number;
  /** True when geocoding was unavailable and we matched on the allowlist alone. */
  geocodingDegraded: boolean;
}

export interface QuoteAvailability {
  acceptingNow: boolean;
  closedReason: string | null;
  isOpen: boolean;
  killSwitch: boolean;
  slotFull: boolean;
  nextOpenAt: string | null;
  schedulingEnabled: boolean;
  slots: { startsAt: string; slotKey: string; label: string; full: boolean }[];
}

export interface Quote {
  pricing: PricingResult;
  zone: QuoteZoneInfo | null;
  availability: QuoteAvailability;
  couponError: string | null;
  couponId: string | null;
  /** True when the discount came from the referral welcome offer rather than a
   *  coupon row. Checkout materialises it into a real coupon on placement. */
  referralSignupApplied: boolean;
  eta: { readyAt: string; windowStart: string; windowEnd: string } | null;
  slotKey: string | null;
  signatureQuantity: number;
  unavailableDrinkIds: string[];
}

interface ResolvedMenu {
  ingredients: Ingredient[];
  drinks: Drink[];
}

async function loadMenu(): Promise<ResolvedMenu> {
  const [ingredients, drinks] = await Promise.all([getIngredients(), getDrinks()]);
  return { ingredients, drinks };
}

export async function resolveQuote(input: ResolveQuoteInput): Promise<Quote> {
  const now = input.now ?? new Date();
  const settings = await getSettings();
  // Every zone, not just the enabled ones: matchZone needs to see a switched-off
  // town to know the address is deliberately excluded rather than unlisted.
  const [menu, zones, hours] = await Promise.all([loadMenu(), getZones(), getBusinessHours()]);

  const signatureQuantity = input.cart.signatures.length;

  // Drinks are priced from the database, never from the client payload, and an
  // out-of-stock drink is dropped from the total rather than silently charged.
  const drinkById = new Map(menu.drinks.map((d) => [d.id, d]));
  const unavailableDrinkIds: string[] = [];
  const drinkLines: { unitPriceCents: number; quantity: number }[] = [];
  for (const line of input.cart.drinks) {
    const drink = drinkById.get(line.drinkId);
    if (!drink || !drink.in_stock) {
      unavailableDrinkIds.push(line.drinkId);
      continue;
    }
    drinkLines.push({ unitPriceCents: drink.price_cents, quantity: line.quantity });
  }

  // --- Zone -----------------------------------------------------------------
  let zoneInfo: QuoteZoneInfo | null = null;
  let deliveryFeeCents = settings.delivery_fee_cents;
  let minSubtotalCents = settings.min_subtotal_cents;
  let freeDeliveryOverCents = settings.free_delivery_over_cents;
  let etaMinutes = settings.default_eta_minutes;

  if (input.address?.city || input.address?.postal_code) {
    const match = matchZone(
      {
        city: input.address.city ?? '',
        postal_code: input.address.postal_code ?? '',
        lat: input.address.lat,
        lng: input.address.lng,
      },
      zones,
      {
        originLat: settings.origin_lat,
        originLng: settings.origin_lng,
        maxRadiusMiles: settings.max_radius_miles,
      },
    );

    const zone = match.zone;
    if (zone) {
      deliveryFeeCents = zone.delivery_fee_cents ?? deliveryFeeCents;
      minSubtotalCents = zone.min_subtotal_cents ?? minSubtotalCents;
      freeDeliveryOverCents = zone.free_delivery_over_cents ?? freeDeliveryOverCents;
      etaMinutes = zone.eta_minutes ?? etaMinutes;
    }

    zoneInfo = {
      deliverable: match.reason !== null,
      zoneId: zone?.id ?? null,
      zoneName: zone?.name ?? (match.reason === 'radius' ? 'Outer service radius' : null),
      reason: match.reason,
      distanceMiles: match.distanceMiles,
      etaMinutes,
      geocodingDegraded: input.address.lat == null || input.address.lng == null,
    };
  }

  // --- Coupon ---------------------------------------------------------------
  const couponCtx = {
    customerId: input.customerId ?? null,
    email: input.email ?? null,
    phone: input.phone ?? null,
    now,
  };
  let coupon = null;
  let couponError: string | null = null;
  let referralSignupApplied = false;

  if (input.couponCode?.trim()) {
    // A code the customer typed always wins over an automatic offer.
    const evaluated = await evaluateCoupon(input.couponCode, couponCtx);
    if (evaluated.ok) coupon = evaluated.coupon;
    else couponError = evaluated.reason;
  }

  if (!coupon && input.referralCode?.trim()) {
    const offer = await evaluateSignupOffer(input.referralCode, couponCtx);
    if (offer.ok) {
      coupon = offer.coupon;
      referralSignupApplied = true;
    } else if (offer.reason && !couponError) {
      couponError = offer.reason;
    }
  }

  if (!coupon) {
    const auto = await findAutoApplyCoupon(couponCtx);
    if (auto?.ok) coupon = auto.coupon;
  }

  const pricing = priceOrder({
    signatureQuantity,
    signatureUnitPriceCents: settings.signature_item_price_cents,
    drinkLines,
    deliveryFeeCents,
    freeDeliveryOverCents,
    minSubtotalCents,
    taxRateBps: settings.tax_rate_bps,
    tipBps: input.tip?.tipBps ?? null,
    tipCents: input.tip?.tipCents ?? null,
    coupon,
  });
  if (pricing.couponRejectedReason) couponError = pricing.couponRejectedReason;

  // --- Availability ---------------------------------------------------------
  const availability = await resolveAvailability(settings, hours, now);

  // --- ETA / slot -----------------------------------------------------------
  const scheduledAt = input.scheduledFor ? new Date(input.scheduledFor) : null;
  const basis = scheduledAt ?? now;
  const window = etaWindow(basis, {
    prepMinutes: settings.prep_minutes,
    travelMinutes: Math.max(0, etaMinutes - settings.prep_minutes),
    paddingMinutes: settings.eta_window_padding_minutes,
  });

  return {
    pricing,
    zone: zoneInfo,
    availability,
    couponError,
    couponId:
      pricing.appliedCouponCode && !referralSignupApplied ? (coupon?.id ?? null) : null,
    referralSignupApplied: referralSignupApplied && Boolean(pricing.appliedCouponCode),
    eta: {
      readyAt: window.readyAt.toISOString(),
      windowStart: window.start.toISOString(),
      windowEnd: window.end.toISOString(),
    },
    slotKey: slotKey(basis, settings.slot_minutes, settings.timezone),
    signatureQuantity,
    unavailableDrinkIds,
  };
}

/** Open/closed, the kill switch, and how full each upcoming slot is. */
async function resolveAvailability(
  settings: Settings,
  hours: Awaited<ReturnType<typeof getBusinessHours>>,
  now: Date,
): Promise<QuoteAvailability> {
  const open = isOpenAt(now, hours, settings.timezone);
  const killSwitch = settings.closed_now === true;

  const slots = settings.scheduling_enabled
    ? buildSlots(now, hours, {
        timeZone: settings.timezone,
        slotMinutes: settings.slot_minutes,
        horizonDays: settings.scheduling_horizon_days,
        leadMinutes: settings.prep_minutes,
      })
    : [];

  // Pacing: an order counts against its slot until it is delivered or cancelled.
  const keys = [slotKey(now, settings.slot_minutes, settings.timezone), ...slots.map((s) => s.slotKey)];
  const counts = keys.length
    ? await sql<{ slot_key: string; count: string }[]>`
        select slot_key, count(*)::text as count from orders
         where slot_key = any(${keys}) and status not in ('delivered','cancelled','pending_payment')
         group by slot_key
      `
    : [];
  const countFor = (key: string) => Number(counts.find((c) => c.slot_key === key)?.count ?? 0);

  const currentSlotFull = countFor(keys[0]) >= settings.max_orders_per_slot;
  const next = nextOpenWindow(now, hours, settings.timezone, settings.scheduling_horizon_days);

  let closedReason: string | null = null;
  if (killSwitch) closedReason = settings.closed_message;
  else if (!open) closedReason = 'We are closed right now.';
  else if (currentSlotFull) closedReason = 'The kitchen is at capacity for the next few minutes.';

  return {
    acceptingNow: open && !killSwitch && !currentSlotFull,
    closedReason,
    isOpen: open,
    killSwitch,
    slotFull: currentSlotFull,
    nextOpenAt: next ? next.start.toISOString() : null,
    schedulingEnabled: settings.scheduling_enabled,
    slots: slots.slice(0, 500).map((s) => ({
      ...s,
      full: countFor(s.slotKey) >= settings.max_orders_per_slot,
    })),
  };
}

// ---------------------------------------------------------------------------
// Order numbers
// ---------------------------------------------------------------------------
const NUMBER_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export async function generateOrderNumber(tx: Db = db): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const bytes = crypto.getRandomValues(new Uint8Array(5));
    const code = Array.from(bytes, (b) => NUMBER_ALPHABET[b % NUMBER_ALPHABET.length]).join('');
    const number = `RV-${code}`;
    const [clash] = await tx`select 1 from orders where order_number = ${number}`;
    if (!clash) return number;
  }
  throw new Error('Could not allocate a unique order number.');
}

// ---------------------------------------------------------------------------
// Status transitions
// ---------------------------------------------------------------------------
export class TransitionError extends Error {}

export interface TransitionArgs {
  orderId: string;
  to: OrderStatus;
  actorType: 'customer' | 'operator' | 'driver' | 'system';
  actorId?: string | null;
  note?: string | null;
  deliveryPhotoUrl?: string | null;
}

/**
 * The only way an order's status changes. Validates the transition, writes the
 * audit row, and stamps the terminal timestamps — all in one transaction so an
 * order can never move without a matching event row.
 */
export async function transitionOrder(args: TransitionArgs): Promise<OrderStatus> {
  return sql.begin(async (tx) => {
    const [order] = await tx<{ status: OrderStatus }[]>`
      select status from orders where id = ${args.orderId} for update
    `;
    if (!order) throw new TransitionError('Order not found.');

    if (order.status === args.to) return order.status; // idempotent re-tap

    const allowed = ALLOWED_TRANSITIONS[order.status] ?? [];
    if (!allowed.includes(args.to)) {
      throw new TransitionError(
        `Cannot move an order from "${order.status}" to "${args.to}".`,
      );
    }

    await tx`
      update orders set
        status = ${args.to},
        delivered_at = ${args.to === 'delivered' ? sql`now()` : sql`delivered_at`},
        cancelled_at = ${args.to === 'cancelled' ? sql`now()` : sql`cancelled_at`},
        cancel_reason = ${args.to === 'cancelled' ? (args.note ?? null) : sql`cancel_reason`},
        delivery_photo_url = coalesce(${args.deliveryPhotoUrl ?? null}, delivery_photo_url)
      where id = ${args.orderId}
    `;

    await tx`
      insert into order_status_events (order_id, from_status, to_status, actor_type, actor_id, note)
      values (${args.orderId}, ${order.status}, ${args.to}, ${args.actorType},
              ${args.actorId ?? null}, ${args.note ?? null})
    `;

    return args.to;
  });
}
