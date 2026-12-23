'use client';

import { useEffect, useState } from 'react';
import { formatCents } from '@/lib/money';
import { CUSTOMER_STATUS_FLOW, STATUS_LABELS, type OrderStatus } from '@/lib/types';
import type { TrackedOrder } from '@/app/order/[number]/page';

/**
 * Customer-facing order status.
 *
 * Polls every 10 seconds rather than holding a realtime socket open — at this
 * scale it is simpler, survives a flaky mobile connection, and the brief
 * explicitly allows it.
 */
export default function OrderTracker({
  order: initial,
  businessName,
  timezone,
  refundWindowHours,
  offerAccount,
  trackingToken,
}: {
  order: TrackedOrder;
  businessName: string;
  timezone: string;
  refundWindowHours: number;
  /** True for a guest order placed by someone with no account yet. */
  offerAccount: boolean;
  trackingToken: string | null;
}) {
  const [order, setOrder] = useState(initial);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const terminal = order.status === 'delivered' || order.status === 'cancelled';

  useEffect(() => {
    if (terminal) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/orders/${order.order_number}${trackingToken ? `?t=${trackingToken}` : ''}`, { cache: 'no-store' });
        const json = await res.json();
        if (json.ok) setOrder(json.data);
      } catch {
        // Transient network failure; the next tick will catch up.
      }
    }, 10_000);
    return () => clearInterval(timer);
  }, [order.order_number, terminal, trackingToken]);

  // Cancellation is the customer's only while the food has not been started.
  // After that they are routed to the operator instead of being stonewalled.
  const canCancel = order.status === 'received' || order.status === 'pending_payment';

  async function cancel() {
    if (!confirm('Cancel this order? Any charge will be refunded.')) return;
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await fetch(`/api/orders/${order.order_number}/cancel${trackingToken ? `?t=${trackingToken}` : ''}`, { method: 'POST' });
      const json = await res.json();
      if (!json.ok) setCancelError(json.error?.message ?? 'Could not cancel that order.');
      else setOrder(json.data);
    } catch {
      setCancelError('Network problem. Please try again.');
    } finally {
      setCancelling(false);
    }
  }

  const timeFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hour: 'numeric', minute: '2-digit',
  });
  const etaLabel =
    order.eta_window_start && order.eta_window_end
      ? `${timeFmt.format(new Date(order.eta_window_start))} – ${timeFmt.format(new Date(order.eta_window_end))}`
      : null;

  const currentIndex = CUSTOMER_STATUS_FLOW.indexOf(order.status);

  return (
    <main id="main" className="mx-auto max-w-md px-4 py-8 sm:max-w-lg">
      <p className="text-sm font-medium uppercase tracking-wide text-brand-700 dark:text-brand-400">
        {businessName}
      </p>
      <h1 className="mt-1 text-2xl font-bold">Order {order.order_number}</h1>

      <p aria-live="polite" className="mt-2 text-lg">
        {STATUS_LABELS[order.status as OrderStatus]}
      </p>

      {order.status === 'pending_payment' && (
        <p className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-950 dark:text-amber-100 dark:ring-amber-900">
          We are waiting for your payment to confirm. If you closed the payment page,
          nothing has been charged.
        </p>
      )}

      {etaLabel && order.status !== 'cancelled' && order.status !== 'delivered' && (
        <p className="mt-1 text-stone-600 dark:text-stone-300">
          Estimated arrival {etaLabel}
        </p>
      )}

      {/* Progress: each step is labelled in text, never colour alone. */}
      <ol className="mt-6 space-y-3">
        {CUSTOMER_STATUS_FLOW.map((step, index) => {
          const done = currentIndex >= index && order.status !== 'cancelled';
          const active = currentIndex === index;
          return (
            <li key={step} className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className={`mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                  done ? 'bg-brand-600 text-white' : 'bg-stone-200 text-stone-500 dark:bg-stone-700'
                }`}
              >
                {done ? '✓' : index + 1}
              </span>
              <span>
                <span className={active ? 'font-semibold' : undefined}>
                  {STATUS_LABELS[step]}
                </span>
                <span className="sr-only">
                  {done ? ' — done' : active ? ' — in progress' : ' — not yet started'}
                </span>
              </span>
            </li>
          );
        })}
      </ol>

      {order.status === 'cancelled' && (
        <p className="mt-4 rounded-xl bg-stone-200 p-3 text-sm dark:bg-stone-800">
          This order was cancelled. Any charge is being refunded.
        </p>
      )}

      {offerAccount && (
        <section
          aria-labelledby="save-heading"
          className="mt-6 rounded-2xl bg-brand-50 p-4 ring-1 ring-brand-200 dark:bg-stone-800 dark:ring-stone-700"
        >
          <h2 id="save-heading" className="font-semibold">
            Want this saved for next time?
          </h2>
          <p className="mt-1 text-sm text-stone-700 dark:text-stone-300">
            Create an account with this email and we will keep your address, your card and this
            order — so reordering with the same removals is one tap.
          </p>
          <a
            href="/signin?next=/account"
            className="mt-3 inline-block min-h-11 rounded-xl bg-brand-600 px-4 py-3 text-sm font-semibold text-white"
          >
            Create an account
          </a>
        </section>
      )}

      <section aria-labelledby="items-heading" className="mt-8">
        <h2 id="items-heading" className="text-lg font-semibold">
          Your order
        </h2>
        <ul className="mt-3 space-y-3">
          {order.items.map((item, index) => (
            <li key={index} className="rounded-xl border border-stone-200 p-3 dark:border-stone-700">
              <div className="flex justify-between gap-3">
                <span className="font-medium">
                  {item.quantity > 1 ? `${item.quantity} × ` : ''}
                  {item.name_snapshot}
                </span>
                <span className="tabular-nums">{formatCents(item.line_total_cents)}</span>
              </div>
              {item.removals.length > 0 && (
                <p className="mt-1 text-sm font-medium text-stone-700 dark:text-stone-300">
                  No {item.removals.join(', no ')}
                </p>
              )}
              {item.special_instructions && (
                <p className="mt-1 text-sm italic text-stone-600 dark:text-stone-400">
                  {item.special_instructions}
                </p>
              )}
            </li>
          ))}
        </ul>

        {order.special_instructions && (
          <p className="mt-3 rounded-xl bg-stone-100 p-3 text-sm dark:bg-stone-800">
            <span className="font-medium">Notes:</span> {order.special_instructions}
          </p>
        )}

        <dl className="mt-4 space-y-1 text-sm">
          <div className="flex justify-between">
            <dt>Subtotal</dt>
            <dd className="tabular-nums">{formatCents(order.subtotal_cents)}</dd>
          </div>
          {order.discount_cents > 0 && (
            <div className="flex justify-between text-green-700 dark:text-green-300">
              <dt>Discount{order.coupon_code ? ` (${order.coupon_code})` : ''}</dt>
              <dd className="tabular-nums">−{formatCents(order.discount_cents)}</dd>
            </div>
          )}
          <div className="flex justify-between">
            <dt>Delivery</dt>
            <dd className="tabular-nums">
              {order.delivery_fee_cents === 0 ? 'Free' : formatCents(order.delivery_fee_cents)}
            </dd>
          </div>
          {order.tax_cents > 0 && (
            <div className="flex justify-between">
              <dt>Tax</dt>
              <dd className="tabular-nums">{formatCents(order.tax_cents)}</dd>
            </div>
          )}
          {order.tip_cents > 0 && (
            <div className="flex justify-between">
              <dt>Tip</dt>
              <dd className="tabular-nums">{formatCents(order.tip_cents)}</dd>
            </div>
          )}
          <div className="flex justify-between border-t border-stone-200 pt-1 text-base font-semibold dark:border-stone-700">
            <dt>Total</dt>
            <dd className="tabular-nums">{formatCents(order.total_cents)}</dd>
          </div>
        </dl>

        {order.payment_method === 'cash' && (
          <p className="mt-2 text-sm font-medium">
            Please have {formatCents(order.total_cents)} ready for the driver.
          </p>
        )}
      </section>

      <section aria-labelledby="delivery-heading" className="mt-8">
        <h2 id="delivery-heading" className="text-lg font-semibold">
          Delivering to
        </h2>
        <address className="mt-2 not-italic text-stone-700 dark:text-stone-300">
          {order.address_line1}
          {order.address_line2 ? `, ${order.address_line2}` : ''}
          <br />
          {order.address_city}, {order.address_postal}
        </address>
        {order.delivery_notes && (
          <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">{order.delivery_notes}</p>
        )}
      </section>

      {canCancel && (
        <div className="mt-8">
          <button
            type="button"
            onClick={cancel}
            disabled={cancelling}
            className="w-full rounded-xl border border-stone-300 px-4 py-3 text-sm font-semibold disabled:opacity-50 dark:border-stone-700"
          >
            {cancelling ? 'Cancelling…' : 'Cancel this order'}
          </button>
          {cancelError && (
            <p className="mt-2 text-sm text-red-700 dark:text-red-300">{cancelError}</p>
          )}
        </div>
      )}

      {!canCancel && !terminal && (
        <p className="mt-8 rounded-xl bg-stone-100 p-3 text-sm dark:bg-stone-800">
          Your order is already being made, so it can no longer be cancelled here.
          Call us and we will sort it out.
        </p>
      )}

      {order.status === 'delivered' && (
        <p className="mt-8 text-sm text-stone-600 dark:text-stone-400">
          Something wrong? Get in touch within {refundWindowHours} hours and we will make it right.
        </p>
      )}

      <p className="mt-10 text-center">
        <a href="/" className="text-sm font-medium underline">
          Order again
        </a>
      </p>
    </main>
  );
}
