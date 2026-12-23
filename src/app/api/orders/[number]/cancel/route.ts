import { NextRequest } from 'next/server';
import { sql } from '@/lib/db';
import { getSettings } from '@/lib/settings';
import { transitionOrder, TransitionError } from '@/lib/orders';
import { releaseRedemption } from '@/lib/coupons';
import { stripe, stripeConfigured } from '@/lib/stripe';
import { contextFor, notifyOrder } from '@/lib/notify';
import { getTrackedOrder } from '@/app/order/[number]/page';
import { CUSTOMER_CANCELLABLE, type OrderStatus } from '@/lib/types';
import { fail, ok, originFrom } from '@/lib/http';

export const dynamic = 'force-dynamic';

/**
 * Customer-initiated cancellation.
 *
 * Only allowed before the order enters the kitchen — after that the food is
 * being made, and the customer is routed to the operator instead.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ number: string }> },
) {
  const { number } = await params;

  const [order] = await sql<
    {
      id: string; status: OrderStatus; payment_status: string;
      stripe_payment_intent_id: string | null; order_number: string;
      contact_name: string | null; contact_phone: string; contact_email: string | null;
      total_cents: number; eta_window_start: Date | null; eta_window_end: Date | null;
      tracking_token: string; customer_id: string | null;
      stripe_checkout_session_id: string | null;
    }[]
  >`
    select id, status, payment_status, stripe_payment_intent_id, order_number,
           contact_name, contact_phone, contact_email, total_cents,
           eta_window_start, eta_window_end, tracking_token, customer_id,
           stripe_checkout_session_id
      from orders where order_number = ${number.toUpperCase()}
  `;
  if (!order) return fail('Order not found.', 'not_found', 404);
  const token = request.nextUrl.searchParams.get('t');
  const { getCurrentCustomer } = await import('@/lib/auth');
  const customer = await getCurrentCustomer().catch(() => null);
  if (token !== order.tracking_token && !(customer && customer.id === order.customer_id)) {
    return fail('Order not found.', 'not_found', 404);
  }

  if (!CUSTOMER_CANCELLABLE.includes(order.status)) {
    // Distinguish "already finished" from "too late to stop", so the customer
    // is not told a delivered or cancelled order is still being cooked.
    const message =
      order.status === 'cancelled'
        ? 'This order has already been cancelled.'
        : order.status === 'delivered'
          ? 'This order has already been delivered.'
          : 'This order is already being made. Please call us and we will sort it out.';
    return fail(message, order.status === 'cancelled' ? 'already_cancelled' : 'too_late', 409);
  }

  try {
    await transitionOrder({
      orderId: order.id,
      to: 'cancelled',
      actorType: 'customer',
      note: 'Cancelled by the customer before the kitchen started it',
    });
  } catch (err) {
    if (err instanceof TransitionError) return fail(err.message, 'transition', 409);
    throw err;
  }

  // Kill any open Stripe session so a cancelled order cannot still be paid.
  if (order.stripe_checkout_session_id && stripeConfigured()) {
    await stripe().checkout.sessions
      .expire(order.stripe_checkout_session_id)
      .catch(() => undefined);
  }
  // Give the coupon back so a cancelled order does not burn a single-use code.
  await releaseRedemption(order.id);

  if (order.payment_status === 'paid' && order.stripe_payment_intent_id && stripeConfigured()) {
    try {
      await stripe().refunds.create(
        { payment_intent: order.stripe_payment_intent_id },
        { idempotencyKey: `refund:${order.id}` },
      );
    } catch (err) {
      // The order is already cancelled; a failed refund is an operator task,
      // not a reason to leave the customer wondering.
      console.error('[cancel] refund failed:', err);
      await sql`
        insert into order_status_events (order_id, from_status, to_status, actor_type, note)
        values (${order.id}, 'cancelled', 'cancelled', 'system',
                'Refund could not be issued automatically — needs manual action')
      `;
    }
  }

  const settings = await getSettings();
  await notifyOrder(
    'cancelled',
    {
      orderId: order.id, phone: order.contact_phone, email: order.contact_email,
      smsOptOut: false, emailOptOut: false,
    },
    contextFor(order, settings.business_name, originFrom(request), settings.timezone),
  );

  const updated = await getTrackedOrder(number, order.tracking_token);
  return ok(updated);
}
