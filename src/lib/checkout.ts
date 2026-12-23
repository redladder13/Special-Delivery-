import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { sql } from './db';
import { getSettings } from './settings';
import { getDrinks, getIngredients } from './menu';
import { resolveQuote } from './orders';
import { generateOrderNumber } from './orders';
import { recordRedemption } from './coupons';
import {
  attachReferral, markReferralFirstOrder, materialiseSignupReward,
} from './referrals';
import { generateReferralCode, type CurrentCustomer } from './auth';
import { createCheckoutSession, ensureStripeCustomer, stripeConfigured } from './stripe';
import { contextFor, notifyOrder } from './notify';
import type { CheckoutRequest } from './validation';

export class CheckoutError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

export interface CheckoutResult {
  orderId: string;
  orderNumber: string;
  /** Present when the customer must be sent to Stripe to pay. */
  checkoutUrl: string | null;
  status: string;
  totalCents: number;
  /** True when this call matched an existing order rather than creating one. */
  reused: boolean;
  trackingToken: string;
}

export interface CheckoutContext {
  customer: CurrentCustomer | null;
  origin: string;
  ip: string | null;
}

export async function placeOrder(
  request: CheckoutRequest,
  ctx: CheckoutContext,
): Promise<CheckoutResult> {
  const settings = await getSettings();

  // 1. Idempotency. A double-tapped Place Order reaches here twice with the
  //    same key; the second call returns the first order instead of charging
  //    again. Checked before any Stripe call.
  const existing = await findByIdempotencyKey(request.idempotencyKey);
  if (existing) return { ...existing, reused: true };

  if (request.cart.signatures.length === 0) {
    throw new CheckoutError('Your order is empty.', 'empty_cart');
  }
  if (request.paymentMethod === 'cash' && !settings.cash_on_delivery_enabled) {
    throw new CheckoutError('Cash on delivery is not available.', 'cash_disabled');
  }
  // Checked before the order row is written. Failing after the insert would
  // leave an orphaned pending_payment order behind on every attempt.
  if (
    request.paymentMethod === 'card' &&
    !stripeConfigured() &&
    !(
      process.env.NODE_ENV === 'development' &&
      process.env.ALLOW_UNPAID_ORDERS === '1'
    )
  ) {
    throw new CheckoutError(
      'Card payments are not available right now.', 'stripe_unconfigured',
    );
  }

  // 2. Re-price on the server. The client's numbers are never trusted; this is
  //    the amount we charge and the amount we store.
  const quote = await resolveQuote({
    cart: request.cart,
    address: request.address,
    couponCode: request.couponCode,
    referralCode: request.referralCode,
    tip: request.tip,
    scheduledFor: request.scheduledFor,
    customerId: ctx.customer?.id ?? null,
    email: request.contact.email ?? ctx.customer?.email ?? null,
    phone: request.contact.phone,
  });

  // A typed coupon that did not apply must never silently become full price.
  if (request.couponCode && quote.couponError) {
    throw new CheckoutError(quote.couponError, 'coupon_invalid');
  }
  if (quote.pricing.totalCents > 0 && quote.pricing.totalCents < 50 && request.paymentMethod === 'card') {
    throw new CheckoutError('That discount leaves a total below the card minimum.', 'total_too_small');
  }

  // 3. Guards, in the order the customer would hit them.
  if (!quote.zone?.deliverable) {
    throw new CheckoutError(
      'That address is outside our delivery area.', 'outside_zone',
    );
  }
  // Bound to a local so the narrowing survives into the transaction closure.
  const zone = quote.zone;
  if (quote.pricing.belowMinimum) {
    throw new CheckoutError(
      `Orders start at $${(quote.pricing.minSubtotalCents / 100).toFixed(2)}.`,
      'below_minimum',
    );
  }
  if (quote.unavailableDrinkIds.length > 0) {
    throw new CheckoutError(
      'One of the drinks just sold out. Remove it and try again.', 'drink_unavailable',
    );
  }
  if (request.scheduledFor) {
    const slot = quote.availability.slots.find(
      (s) => s.startsAt === new Date(request.scheduledFor!).toISOString(),
    );
    if (!slot) throw new CheckoutError('That time is no longer available.', 'slot_unavailable');
    if (slot.full) throw new CheckoutError('That time just filled up.', 'slot_full');
  } else if (!quote.availability.acceptingNow) {
    throw new CheckoutError(
      quote.availability.closedReason ?? 'We are not accepting orders right now.',
      'closed',
    );
  }

  // 4. Resolve the customer record. Guests get one too — it is what carries the
  //    phone number, and it lets them claim the order later by signing up.
  const customerId = await resolveCustomer(request, ctx);

  const [ingredients, drinks] = await Promise.all([getIngredients(), getDrinks()]);
  const ingredientById = new Map(ingredients.map((i) => [i.id, i]));
  const drinkById = new Map(drinks.map((d) => [d.id, d]));

  const ipHash = ctx.ip
    ? createHash('sha256').update(`${process.env.IP_HASH_SALT ?? 'salt'}:${ctx.ip}`).digest('hex')
    : null;

  const created = await sql.begin(async (tx) => {
    const orderNumber = await generateOrderNumber(tx);
    const p = quote.pricing;

    const [order] = await tx<{ id: string; order_number: string; tracking_token: string }[]>`
      insert into orders (
        order_number, customer_id, is_guest, status,
        contact_name, contact_phone, contact_email,
        address_line1, address_line2, address_city, address_state, address_postal,
        address_lat, address_lng, delivery_notes, zone_id, zone_name,
        subtotal_cents, discount_cents, delivery_fee_cents, tax_rate_bps, tax_cents,
        tip_cents, total_cents, coupon_id, coupon_code,
        payment_method, payment_status, idempotency_key,
        special_instructions, scheduled_for, slot_key,
        estimated_ready_at, eta_window_start, eta_window_end,
        device_fingerprint, ip_hash, tracking_token
      ) values (
        ${orderNumber}, ${customerId}, ${!ctx.customer}, 'pending_payment',
        ${request.contact.name}, ${request.contact.phone}, ${request.contact.email ?? null},
        ${request.address.line1}, ${request.address.line2 ?? null}, ${request.address.city},
        ${request.address.state}, ${request.address.postal_code},
        ${request.address.lat ?? null}, ${request.address.lng ?? null},
        ${request.address.delivery_notes ?? null}, ${zone.zoneId}, ${zone.zoneName},
        ${p.subtotalCents}, ${p.discountCents}, ${p.deliveryFeeCents}, ${p.taxRateBps},
        ${p.taxCents}, ${p.tipCents}, ${p.totalCents},
        ${quote.couponId}, ${p.appliedCouponCode},
        ${request.paymentMethod}, 'pending', ${request.idempotencyKey},
        ${request.specialInstructions ?? null},
        ${request.scheduledFor ? new Date(request.scheduledFor) : null}, ${quote.slotKey},
        ${quote.eta ? new Date(quote.eta.readyAt) : null},
        ${quote.eta ? new Date(quote.eta.windowStart) : null},
        ${quote.eta ? new Date(quote.eta.windowEnd) : null},
        ${request.deviceFingerprint ?? null}, ${ipHash}, ${randomBytes(24).toString('hex')}
      )
      on conflict (idempotency_key) do nothing
      returning id, order_number, tracking_token
    `;

    // Lost the race against a concurrent identical submit; the other one wins.
    if (!order) return null;

    // The welcome offer was priced as a synthetic coupon so the quote endpoint
    // could show it without writing rows. Now that the order is real, turn it
    // into a real coupon so the redemption is auditable like any other.
    let couponId = quote.couponId;
    if (quote.referralSignupApplied && request.referralCode) {
      couponId = await materialiseSignupReward(customerId, request.referralCode, tx);
      await tx`
        update orders set coupon_id = ${couponId}, coupon_code = ${quote.pricing.appliedCouponCode}
         where id = ${order.id}
      `;
    }

    let position = 0;
    for (const line of request.cart.signatures) {
      const [item] = await tx<{ id: string }[]>`
        insert into order_items (
          order_id, kind, name_snapshot, unit_price_cents, quantity,
          line_total_cents, special_instructions, position
        ) values (
          ${order.id}, 'signature', ${settings.signature_item_name},
          ${settings.signature_item_price_cents}, 1,
          ${settings.signature_item_price_cents}, ${line.specialInstructions ?? null}, ${position++}
        ) returning id
      `;

      // Removals are snapshotted by name: the kitchen ticket must still read
      // "NO ONIONS" after the operator renames or retires that ingredient.
      for (const ingredientId of line.removedIngredientIds) {
        const ingredient = ingredientById.get(ingredientId);
        if (!ingredient || !ingredient.is_removable) continue;
        await tx`
          insert into order_item_removals (order_item_id, ingredient_id, ingredient_name_snapshot)
          values (${item.id}, ${ingredient.id}, ${ingredient.name})
        `;
      }
    }

    for (const line of request.cart.drinks) {
      const drink = drinkById.get(line.drinkId);
      if (!drink || !drink.in_stock) continue;
      await tx`
        insert into order_items (
          order_id, kind, drink_id, name_snapshot, unit_price_cents, quantity,
          line_total_cents, position
        ) values (
          ${order.id}, 'drink', ${drink.id},
          ${drink.size ? `${drink.name} (${drink.size})` : drink.name},
          ${drink.price_cents}, ${line.quantity},
          ${drink.price_cents * line.quantity}, ${position++}
        )
      `;
    }

    await tx`
      insert into order_status_events (order_id, from_status, to_status, actor_type, note)
      values (${order.id}, null, 'pending_payment', 'system', 'Order created')
    `;

    if (couponId) {
      await recordRedemption(tx, {
        couponId,
        orderId: order.id,
        customerId,
        amountCents: p.discountCents,
      });
    }

    // Referral attribution happens at first order, not at signup, so we can
    // de-duplicate on the phone number and delivery address too.
    if (request.referralCode && customerId) {
      const attached = await attachReferral(
        {
          code: request.referralCode,
          referredCustomerId: customerId,
          referredEmail: request.contact.email ?? null,
          referredPhone: request.contact.phone,
          addressLine1: request.address.line1,
          addressPostal: request.address.postal_code,
          currentOrderId: order.id,
          deviceFingerprint: request.deviceFingerprint ?? null,
          ipHash,
        },
        tx,
      );
      if (attached.ok) await markReferralFirstOrder(customerId, order.id, tx);
    }

    return order;
  });

  if (!created) {
    const settled = await findByIdempotencyKey(request.idempotencyKey);
    if (settled) return { ...settled, reused: true };
    throw new CheckoutError('Could not place that order. Please try again.', 'race_lost');
  }

  // 5. Payment. Cash orders skip Stripe and go straight onto the board, flagged
  //    so the driver knows to collect.
  if (request.paymentMethod === 'cash') {
    await markOrderAccepted(created.id, 'Cash on delivery');
    await sendConfirmation(created.id, ctx.origin);
    return {
      orderId: created.id,
      orderNumber: created.order_number,
      checkoutUrl: null,
      status: 'received',
      totalCents: quote.pricing.totalCents,
      reused: false,
      trackingToken: created.tracking_token,
    };
  }

  if (!stripeConfigured()) {
    // Development convenience only, and unreachable in production thanks to the
    // guard above: with no Stripe keys there is nothing to charge, so the order
    // is accepted locally to keep the rest of the flow testable.
    await markOrderAccepted(created.id, 'Accepted without payment (Stripe not configured)');
    await sendConfirmation(created.id, ctx.origin);
    return {
      orderId: created.id,
      orderNumber: created.order_number,
      checkoutUrl: null,
      status: 'received',
      totalCents: quote.pricing.totalCents,
      reused: false,
      trackingToken: created.tracking_token,
    };
  }

  if (quote.pricing.totalCents === 0) {
    await sql`update orders set payment_status = 'paid' where id = ${created.id}`;
    await markOrderAccepted(created.id, 'Fully discounted — no charge');
    await sendConfirmation(created.id, ctx.origin);
    return {
      orderId: created.id, orderNumber: created.order_number, checkoutUrl: null,
      status: 'received', totalCents: 0, reused: false,
      trackingToken: created.tracking_token,
    };
  }

  const stripeCustomerId = ctx.customer
    ? await ensureStripeCustomer(
        ctx.customer.stripe_customer_id,
        ctx.customer.email ?? request.contact.email ?? null,
        request.contact.name,
        request.contact.phone,
      )
    : null;

  if (ctx.customer && stripeCustomerId && !ctx.customer.stripe_customer_id) {
    await sql`
      update customers set stripe_customer_id = ${stripeCustomerId} where id = ${ctx.customer.id}
    `;
  }

  const session = await createCheckoutSession({
    orderId: created.id,
    orderNumber: created.order_number,
    totalCents: quote.pricing.totalCents,
    description: describeOrder(request, settings.signature_item_name),
    customerEmail: request.contact.email ?? null,
    stripeCustomerId,
    successUrl: `${ctx.origin}/order/${created.order_number}?paid=1&t=${created.tracking_token}`,
    cancelUrl: `${ctx.origin}/?cancelled=${created.order_number}`,
    idempotencyKey: request.idempotencyKey,
  });

  await sql`
    update orders set stripe_checkout_session_id = ${session.id},
                      stripe_payment_intent_id = ${
                        typeof session.payment_intent === 'string' ? session.payment_intent : null
                      }
     where id = ${created.id}
  `;

  return {
    orderId: created.id,
    orderNumber: created.order_number,
    checkoutUrl: session.url,
    status: 'pending_payment',
    totalCents: quote.pricing.totalCents,
    reused: false,
    trackingToken: created.tracking_token,
  };
}

function describeOrder(request: CheckoutRequest, itemName: string): string {
  const drinks = request.cart.drinks.reduce((n, d) => n + d.quantity, 0);
  const parts = [`${request.cart.signatures.length} × ${itemName}`];
  if (drinks > 0) parts.push(`${drinks} drink${drinks === 1 ? '' : 's'}`);
  return parts.join(', ');
}

async function findByIdempotencyKey(
  key: string,
): Promise<Omit<CheckoutResult, 'reused'> | null> {
  const [row] = await sql<
    {
      id: string; order_number: string; status: string;
      total_cents: number; stripe_checkout_session_id: string | null; tracking_token: string;
    }[]
  >`
    select id, order_number, status, total_cents, stripe_checkout_session_id, tracking_token
      from orders where idempotency_key = ${key}
  `;
  if (!row) return null;

  // Hand back the same Stripe session so the customer resumes rather than
  // starting a second payment.
  let checkoutUrl: string | null = null;
  if (row.status === 'pending_payment' && row.stripe_checkout_session_id && stripeConfigured()) {
    try {
      const { stripe } = await import('./stripe');
      const session = await stripe().checkout.sessions.retrieve(row.stripe_checkout_session_id);
      if (session.status === 'open') checkoutUrl = session.url;
    } catch (err) {
      console.error('[checkout] could not re-open session:', err);
    }
  }

  return {
    orderId: row.id,
    orderNumber: row.order_number,
    checkoutUrl,
    status: row.status,
    totalCents: row.total_cents,
    trackingToken: row.tracking_token,
  };
}

async function resolveCustomer(
  request: CheckoutRequest,
  ctx: CheckoutContext,
): Promise<string> {
  if (ctx.customer) {
    // Keep the account's phone current — drivers rely on it.
    await sql`
      update customers
         set phone = ${request.contact.phone},
             name = coalesce(name, ${request.contact.name}),
             email = coalesce(email, ${request.contact.email ?? null})
       where id = ${ctx.customer.id}
    `;
    return ctx.customer.id;
  }

  // Match an existing guest on email first, then phone, so repeat guests build
  // one history instead of a new record per order.
  const email = request.contact.email ?? null;
  const [found] = await sql<{ id: string }[]>`
    select id from customers
     where auth_user_id is null
       and ((${email}::text is not null and email = ${email}::text)
        or phone = ${request.contact.phone})
     order by (email = ${email}::text) desc nulls last, created_at
     limit 1
  `;
  if (found) {
    await sql`
      update customers set phone = ${request.contact.phone},
                           email = coalesce(email, ${email}),
                           name = coalesce(name, ${request.contact.name})
       where id = ${found.id}
    `;
    return found.id;
  }

  // Two simultaneous first-time orders from the same email both reach here
  // having found nothing, so the insert has to settle the race rather than
  // raise a duplicate-key error and lose one of the orders.
  const [created] = await sql<{ id: string }[]>`
    insert into customers (email, phone, name, referral_code)
    values (${email}, ${request.contact.phone}, ${request.contact.name},
            ${await generateReferralCode()})
    on conflict (email) where email is not null
      do update set phone = excluded.phone,
                    name = coalesce(customers.name, excluded.name),
                    updated_at = now()
    returning id
  `;
  return created.id;
}

/** Move an order onto the kitchen board and log why. */
export async function markOrderAccepted(orderId: string, note: string): Promise<void> {
  const { transitionOrder } = await import('./orders');
  await transitionOrder({
    orderId, to: 'received', actorType: 'system', note,
  });
}

export async function sendConfirmation(orderId: string, origin: string): Promise<void> {
  const settings = await getSettings();
  const [order] = await sql<
    {
      id: string; order_number: string; contact_name: string | null;
      contact_phone: string; contact_email: string | null; total_cents: number;
      eta_window_start: Date | null; eta_window_end: Date | null;
      customer_id: string | null; tracking_token: string;
    }[]
  >`
    select id, order_number, contact_name, contact_phone, contact_email,
           total_cents, eta_window_start, eta_window_end, customer_id, tracking_token
      from orders where id = ${orderId}
  `;
  if (!order) return;

  const [prefs] = order.customer_id
    ? await sql<{ sms_opt_out: boolean; email_opt_out: boolean }[]>`
        select sms_opt_out, email_opt_out from customers where id = ${order.customer_id}`
    : [{ sms_opt_out: false, email_opt_out: false }];

  await notifyOrder(
    'order_confirmed',
    {
      orderId: order.id,
      phone: order.contact_phone,
      email: order.contact_email,
      smsOptOut: prefs?.sms_opt_out ?? false,
      emailOptOut: prefs?.email_opt_out ?? false,
    },
    contextFor(order, settings.business_name, origin, settings.timezone),
  );
}
