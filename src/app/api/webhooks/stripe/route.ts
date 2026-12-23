import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { sql } from '@/lib/db';
import { stripe } from '@/lib/stripe';
import { markOrderAccepted, sendConfirmation } from '@/lib/checkout';
import { releaseRedemption } from '@/lib/coupons';
import { getSettings } from '@/lib/settings';
import { contextFor, notifyOrder } from '@/lib/notify';
import { originFrom } from '@/lib/http';

export const dynamic = 'force-dynamic';
// Signature verification needs the raw body, so this route must not be cached
// or run on an edge runtime that mangles it.
export const runtime = 'nodejs';

/**
 * The only place an order becomes "paid".
 *
 * A client-side success callback proves nothing — the customer can close the
 * tab, the redirect can fail, or the URL can be forged. Stripe's signed webhook
 * is the source of truth, and every handler here is idempotent because Stripe
 * retries.
 */
export async function POST(request: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    console.error('[stripe-webhook] STRIPE_WEBHOOK_SECRET is not set.');
    return NextResponse.json({ received: false }, { status: 500 });
  }

  const signature = request.headers.get('stripe-signature');
  if (!signature) return NextResponse.json({ received: false }, { status: 400 });

  const raw = await request.text();
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(raw, signature, secret);
  } catch (err) {
    console.error('[stripe-webhook] signature verification failed:', err);
    return NextResponse.json({ received: false }, { status: 400 });
  }

  const origin = originFrom(request);

  try {
    switch (event.type) {
      case 'checkout.session.completed':
        await onCheckoutCompleted(event.data.object, origin);
        break;
      case 'payment_intent.succeeded':
        await onPaymentSucceeded(event.data.object, origin);
        break;
      case 'payment_intent.payment_failed':
        await onPaymentFailed(event.data.object);
        break;
      case 'checkout.session.expired':
        await onSessionExpired(event.data.object);
        break;
      case 'charge.refunded':
        await onRefunded(event.data.object, origin);
        break;
      default:
        break;
    }
  } catch (err) {
    // A 500 makes Stripe retry, which is what we want for a transient failure.
    console.error(`[stripe-webhook] handler for ${event.type} failed:`, err);
    return NextResponse.json({ received: false }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}

async function orderIdFor(
  reference: { client_reference_id?: string | null; metadata?: Stripe.Metadata | null },
): Promise<string | null> {
  return reference.client_reference_id ?? reference.metadata?.order_id ?? null;
}

async function onCheckoutCompleted(session: Stripe.Checkout.Session, origin: string) {
  const orderId = await orderIdFor(session);
  if (!orderId) return;
  if (session.payment_status !== 'paid') return;

  const paymentIntentId =
    typeof session.payment_intent === 'string'
      ? session.payment_intent
      : (session.payment_intent?.id ?? null);

  await markPaid(orderId, paymentIntentId, origin);
  await saveCardFromIntent(orderId, paymentIntentId, session);
}

async function onPaymentSucceeded(intent: Stripe.PaymentIntent, origin: string) {
  const orderId = await orderIdFor(intent);
  if (orderId) {
    await markPaid(orderId, intent.id, origin);
    return;
  }
  // Checkout-created intents carry our metadata on the session, not the intent,
  // so fall back to the identifier we stored when the session was made.
  const [row] = await sql<{ id: string }[]>`
    select id from orders where stripe_payment_intent_id = ${intent.id}
  `;
  if (row) await markPaid(row.id, intent.id, origin);
}

/** Idempotent: the first call flips the order, later retries no-op. */
async function markPaid(orderId: string, paymentIntentId: string | null, origin: string) {
  const [order] = await sql<{ status: string; payment_status: string }[]>`
    select status, payment_status from orders where id = ${orderId}`;
  if (!order) return;
  if (order.payment_status === 'refunded' || order.payment_status === 'partially_refunded') return;

  if (order.status === 'cancelled') {
    // Paid after cancellation: refund automatically, never cook it.
    if (paymentIntentId) {
      await stripe().refunds.create(
        { payment_intent: paymentIntentId },
        { idempotencyKey: `refund:${orderId}` },
      ).catch((err) => console.error('[webhook] paid-after-cancel refund failed:', err));
    }
    await sql`update orders set payment_status = 'refunded',
                stripe_payment_intent_id = coalesce(${paymentIntentId}, stripe_payment_intent_id)
               where id = ${orderId}`;
    return;
  }

  await sql`
    update orders
       set payment_status = 'paid',
           stripe_payment_intent_id = coalesce(${paymentIntentId}, stripe_payment_intent_id)
     where id = ${orderId} and payment_status <> 'paid'`;
  // Drive acceptance on every delivery of the event: if a prior attempt died
  // after flipping payment_status, this retry still gets it on the board.
  // transitionOrder no-ops when already past pending_payment.
  if (order.status === 'pending_payment') {
    await markOrderAccepted(orderId, 'Payment confirmed by Stripe');
    await sendConfirmation(orderId, origin);
  }
}

async function onPaymentFailed(intent: Stripe.PaymentIntent) {
  const orderId = await orderIdFor(intent);
  const target = orderId
    ? orderId
    : (
        await sql<{ id: string }[]>`
          select id from orders where stripe_payment_intent_id = ${intent.id}`
      )[0]?.id;
  if (!target) return;

  // The order stays in pending_payment so the customer can retry the same
  // order rather than rebuilding it; only the reason is recorded.
  await sql`update orders set payment_status = 'failed'
             where id = ${target} and payment_status in ('pending', 'failed')`;
  await sql`
    insert into order_status_events (order_id, from_status, to_status, actor_type, note)
    values (${target}, 'pending_payment', 'pending_payment', 'system',
            ${`Payment failed: ${intent.last_payment_error?.message ?? 'declined'}`})
  `;
}

async function onSessionExpired(session: Stripe.Checkout.Session) {
  const orderId = await orderIdFor(session);
  if (!orderId) return;

  const [order] = await sql<{ status: string }[]>`
    select status from orders where id = ${orderId}
  `;
  if (!order || order.status !== 'pending_payment') return;

  // Free the pacing slot and release any coupon the abandoned order was holding.
  const [cancelled] = await sql<{ id: string }[]>`
    update orders set status = 'cancelled', cancelled_at = now(),
                      cancel_reason = 'Checkout expired without payment'
     where id = ${orderId} and status = 'pending_payment'
    returning id
  `;
  if (!cancelled) return; // payment landed first; do not release its coupon
  await sql`
    insert into order_status_events (order_id, from_status, to_status, actor_type, note)
    values (${orderId}, 'pending_payment', 'cancelled', 'system', 'Stripe checkout session expired')
  `;
  await releaseRedemption(orderId);
}

async function onRefunded(charge: Stripe.Charge, origin: string) {
  const intentId = typeof charge.payment_intent === 'string' ? charge.payment_intent : null;
  if (!intentId) return;

  const [order] = await sql<
    {
      id: string; order_number: string; contact_name: string | null; contact_phone: string;
      contact_email: string | null; total_cents: number;
      eta_window_start: Date | null; eta_window_end: Date | null;
    }[]
  >`
    update orders
       set amount_refunded_cents = ${charge.amount_refunded},
           payment_status = case
             when ${charge.amount_refunded} >= total_cents then 'refunded'
             else 'partially_refunded' end
     where stripe_payment_intent_id = ${intentId}
    returning id, order_number, contact_name, contact_phone, contact_email,
              total_cents, eta_window_start, eta_window_end, tracking_token
  `;
  if (!order) return;

  const settings = await getSettings();
  await notifyOrder(
    'refunded',
    {
      orderId: order.id, phone: order.contact_phone, email: order.contact_email,
      smsOptOut: false, emailOptOut: false,
    },
    contextFor(order, settings.business_name, origin, settings.timezone),
  );
}

/** Persist the brand/last4 of a saved card. Never the PAN, never the CVV. */
async function saveCardFromIntent(
  orderId: string,
  paymentIntentId: string | null,
  session: Stripe.Checkout.Session,
) {
  if (!paymentIntentId) return;

  const [order] = await sql<{ customer_id: string | null }[]>`
    select customer_id from orders where id = ${orderId}
  `;
  if (!order?.customer_id) return;

  const stripeCustomerId =
    typeof session.customer === 'string' ? session.customer : (session.customer?.id ?? null);
  if (stripeCustomerId) {
    await sql`
      update customers set stripe_customer_id = ${stripeCustomerId}
       where id = ${order.customer_id} and stripe_customer_id is null
    `;
  }

  const intent = await stripe().paymentIntents.retrieve(paymentIntentId, {
    expand: ['payment_method'],
  });
  const method = intent.payment_method;
  if (!method || typeof method === 'string' || method.type !== 'card' || !method.card) return;

  await sql`
    insert into saved_cards (customer_id, stripe_payment_method_id, brand, last4, exp_month, exp_year)
    values (${order.customer_id}, ${method.id}, ${method.card.brand},
            ${method.card.last4}, ${method.card.exp_month}, ${method.card.exp_year})
    on conflict (stripe_payment_method_id) do nothing
  `;
}
