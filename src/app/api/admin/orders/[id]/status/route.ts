import { NextRequest } from 'next/server';
import { z } from 'zod';
import { sql } from '@/lib/db';
import { AuthError, requireOperator } from '@/lib/auth';
import { transitionOrder, TransitionError } from '@/lib/orders';
import { releaseRedemption } from '@/lib/coupons';
import { settleDueReferrals } from '@/lib/referrals';
import { getSettings } from '@/lib/settings';
import { contextFor, notifyOrder } from '@/lib/notify';
import type { TemplateName } from '@/lib/notify/templates';
import { fail, fromZodError, ok, originFrom } from '@/lib/http';
import { stripe, stripeConfigured } from '@/lib/stripe';
import type { OrderStatus } from '@/lib/types';

export const dynamic = 'force-dynamic';

const schema = z.object({
  to: z.enum(['received', 'in_kitchen', 'out_for_delivery', 'delivered', 'cancelled']),
  note: z.string().trim().max(300).optional().nullable(),
  deliveryPhotoUrl: z.string().url().max(500).optional().nullable(),
  estimatedReadyAt: z.string().datetime().optional().nullable(),
});

/** Which status changes the customer hears about, and how. */
const NOTIFY_ON: Partial<Record<OrderStatus, TemplateName>> = {
  in_kitchen: 'in_kitchen',
  out_for_delivery: 'out_for_delivery',
  delivered: 'delivered',
  cancelled: 'cancelled',
};

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  let operator;
  try {
    operator = await requireOperator(['kitchen', 'driver', 'admin']);
  } catch (err) {
    if (err instanceof AuthError) return fail(err.message, 'unauthorized', 401);
    throw err;
  }

  const { id } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail('Expected a JSON body.', 'bad_json');
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) return fromZodError(parsed.error as z.ZodError);

  // Per-transition roles: drivers deliver, kitchen cooks, only admin cancels
  // or manually accepts (pending_payment -> received bypasses payment).
  const ROLE_TARGETS: Record<string, string[]> = {
    admin: ['received', 'in_kitchen', 'out_for_delivery', 'delivered', 'cancelled'],
    kitchen: ['in_kitchen', 'out_for_delivery'],
    driver: ['out_for_delivery', 'delivered'],
  };
  if (!ROLE_TARGETS[operator.role]?.includes(parsed.data.to)) {
    return fail('Your role cannot make that change.', 'forbidden', 403);
  }

  try {
    await transitionOrder({
      orderId: id,
      to: parsed.data.to,
      actorType: operator.role === 'driver' ? 'driver' : 'operator',
      actorId: operator.email,
      note: parsed.data.note,
      deliveryPhotoUrl: parsed.data.deliveryPhotoUrl,
    });
  } catch (err) {
    if (err instanceof TransitionError) return fail(err.message, 'transition', 409);
    throw err;
  }

  if (parsed.data.estimatedReadyAt) {
    await sql`
      update orders set estimated_ready_at = ${new Date(parsed.data.estimatedReadyAt)}
       where id = ${id}
    `;
  }

  if (parsed.data.to === 'cancelled') {
    await releaseRedemption(id);
    const [paid] = await sql<{ payment_status: string; stripe_payment_intent_id: string | null }[]>`
      select payment_status, stripe_payment_intent_id from orders where id = ${id}`;
    if (paid?.payment_status === 'paid' && paid.stripe_payment_intent_id && stripeConfigured()) {
      try {
        await stripe().refunds.create(
          { payment_intent: paid.stripe_payment_intent_id },
          { idempotencyKey: `refund:${id}` },
        );
      } catch (err) {
        console.error('[admin-cancel] refund failed:', err);
        await sql`
          insert into order_status_events (order_id, from_status, to_status, actor_type, note)
          values (${id}, 'cancelled', 'cancelled', 'system',
                  'Refund could not be issued automatically — needs manual action')`;
      }
    }
  }
  if (parsed.data.to === 'delivered') {
    // Cash is collected at the door; mark it paid so reports/referrals count it.
    await sql`update orders set payment_status = 'paid'
               where id = ${id} and payment_method = 'cash' and payment_status = 'pending'`;
  }

  const [order] = await sql<
    {
      id: string; order_number: string; contact_name: string | null; contact_phone: string;
      contact_email: string | null; total_cents: number;
      eta_window_start: Date | null; eta_window_end: Date | null; customer_id: string | null;
      tracking_token: string;
    }[]
  >`
    select id, order_number, contact_name, contact_phone, contact_email, total_cents,
           eta_window_start, eta_window_end, customer_id, tracking_token
      from orders where id = ${id}
  `;

  const template = NOTIFY_ON[parsed.data.to];
  if (order && template) {
    const [prefs] = order.customer_id
      ? await sql<{ sms_opt_out: boolean; email_opt_out: boolean }[]>`
          select sms_opt_out, email_opt_out from customers where id = ${order.customer_id}`
      : [{ sms_opt_out: false, email_opt_out: false }];

    const settings = await getSettings();
    await notifyOrder(
      template,
      {
        orderId: order.id, phone: order.contact_phone, email: order.contact_email,
        smsOptOut: prefs?.sms_opt_out ?? false, emailOptOut: prefs?.email_opt_out ?? false,
      },
      contextFor(order, settings.business_name, originFrom(request), settings.timezone),
    );
  }

  // A delivery may make a referral due, though usually the refund window means
  // the scheduled sweep is what actually pays it out.
  if (parsed.data.to === 'delivered') {
    settleDueReferrals().catch((err) =>
      console.error('[status] referral settlement failed:', err),
    );
  }

  return ok({ status: parsed.data.to });
}
