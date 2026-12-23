import 'server-only';
import Stripe from 'stripe';
import { stripeKeyUsable } from './stripe-keys';

/**
 * Stripe is the only thing that ever sees card data. We use Checkout Sessions,
 * so the PAN never reaches this server and the project stays in SAQ-A scope.
 * Apple Pay and Google Pay come for free with Checkout on a mobile browser,
 * which matters because most orders will be placed on a phone.
 */

let cached: Stripe | null = null;

export function stripe(): Stripe {
  if (cached) return cached;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set.');
  cached = new Stripe(key, { apiVersion: '2025-02-24.acacia' });
  return cached;
}

export function stripeConfigured(): boolean {
  // A test key in production charges nothing real; treat as unconfigured.
  // Live keys are sk_live_ (classic) or rk_live_ (full-access restricted key,
  // which is what Stripe's dashboard now creates for new accounts).
  return stripeKeyUsable(process.env.STRIPE_SECRET_KEY, process.env.NODE_ENV);
}

/** One line item for the whole order. Stripe shows our own breakdown on the
 *  review screen, and a single line keeps the charged amount exactly equal to
 *  the total our pricing engine computed. */
export interface CheckoutArgs {
  orderId: string;
  orderNumber: string;
  totalCents: number;
  description: string;
  customerEmail: string | null;
  stripeCustomerId: string | null;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
}

export async function createCheckoutSession(args: CheckoutArgs): Promise<Stripe.Checkout.Session> {
  return stripe().checkout.sessions.create(
    {
      mode: 'payment',
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'usd',
            unit_amount: args.totalCents,
            product_data: {
              name: `Order ${args.orderNumber}`,
              description: args.description.slice(0, 300),
            },
          },
        },
      ],
      ...(args.stripeCustomerId
        ? { customer: args.stripeCustomerId }
        : { customer_creation: 'always' as const, customer_email: args.customerEmail ?? undefined }),
      // Saves the card against the Customer so it is offered on the next order.
      payment_intent_data: {
        setup_future_usage: 'off_session',
        metadata: { order_id: args.orderId, order_number: args.orderNumber },
      },
      client_reference_id: args.orderId,
      metadata: { order_id: args.orderId, order_number: args.orderNumber },
      success_url: args.successUrl,
      cancel_url: args.cancelUrl,
      // Expiry keeps abandoned orders from occupying a pacing slot forever.
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    },
    // Stripe-side idempotency, matching our own order idempotency key, so a
    // double tap cannot produce two sessions and two charges.
    { idempotencyKey: `checkout:${args.idempotencyKey}` },
  );
}

export async function ensureStripeCustomer(
  existingId: string | null,
  email: string | null,
  name: string | null,
  phone: string | null,
): Promise<string | null> {
  if (existingId) return existingId;
  if (!stripeConfigured()) return null;
  const customer = await stripe().customers.create({
    email: email ?? undefined,
    name: name ?? undefined,
    phone: phone ?? undefined,
  });
  return customer.id;
}
