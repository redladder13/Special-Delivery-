'use client';

import { useState } from 'react';
import { formatCents } from '@/lib/money';
import type { BoardOrder } from '@/lib/admin';

/**
 * The driver's run, built for one hand on a phone: address, a tap to navigate,
 * a tap to call, a tap to mark delivered. Everything else is noise on the road.
 */
export default function DriverList({
  initialOrders,
  timezone,
}: {
  initialOrders: BoardOrder[];
  timezone: string;
}) {
  const [orders, setOrders] = useState(initialOrders);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function markDelivered(order: BoardOrder, photoUrl?: string) {
    setBusyId(order.id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/orders/${order.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: 'delivered', deliveryPhotoUrl: photoUrl ?? null }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? 'Could not update that order.');
        return;
      }
      setOrders((prev) =>
        prev.map((o) =>
          o.id === order.id
            ? { ...o, status: 'delivered', delivered_at: new Date().toISOString() }
            : o,
        ),
      );
    } catch {
      setError('Network problem. The order was not updated.');
    } finally {
      setBusyId(null);
    }
  }

  const timeFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hour: 'numeric', minute: '2-digit',
  });

  const active = orders.filter((o) => o.status !== 'delivered');
  const done = orders.filter((o) => o.status === 'delivered');

  return (
    <div className="mx-auto max-w-md px-3 py-4">
      <h1 className="text-xl font-bold">Today&apos;s deliveries</h1>

      <div aria-live="assertive">
        {error && (
          <p className="mt-3 rounded-xl bg-red-100 p-3 text-sm text-red-900 dark:bg-red-950 dark:text-red-100">
            {error}
          </p>
        )}
      </div>

      {active.length === 0 && (
        <p className="mt-4 rounded-xl border border-dashed border-stone-300 p-4 text-sm dark:border-stone-700">
          Nothing to deliver right now.
        </p>
      )}

      <ul className="mt-4 space-y-3">
        {active.map((order) => {
          const destination = encodeURIComponent(
            `${order.address_line1}, ${order.address_city}, ${order.address_postal}`,
          );
          return (
            <li
              key={order.id}
              className="rounded-xl border border-stone-300 bg-white p-4 dark:border-stone-700 dark:bg-stone-900"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="font-mono font-bold">{order.order_number}</p>
                <span className="rounded bg-stone-200 px-2 py-0.5 text-xs font-semibold uppercase dark:bg-stone-700">
                  {order.status === 'out_for_delivery' ? 'On the road' : 'Being made'}
                </span>
              </div>

              <p className="mt-2 text-lg font-semibold">{order.address_line1}</p>
              {order.address_line2 && <p className="text-base">{order.address_line2}</p>}
              <p className="text-base">
                {order.address_city}, {order.address_postal}
              </p>
              {order.delivery_notes && (
                <p className="mt-2 rounded-lg bg-yellow-100 p-2 text-base font-semibold text-yellow-950 dark:bg-yellow-900 dark:text-yellow-50">
                  {order.delivery_notes}
                </p>
              )}

              <p className="mt-2 text-sm text-stone-600 dark:text-stone-400">
                {order.contact_name} · due{' '}
                {order.eta_window_end ? timeFmt.format(new Date(order.eta_window_end)) : 'asap'}
              </p>

              {order.payment_method === 'cash' && (
                <p className="mt-2 rounded-lg bg-yellow-200 p-2 text-base font-black uppercase text-yellow-950">
                  Collect {formatCents(order.total_cents)} in cash
                </p>
              )}

              <div className="mt-3 grid grid-cols-2 gap-2">
                {/* A geo: URI opens whichever map app the driver actually uses. */}
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${destination}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-12 items-center justify-center rounded-xl bg-stone-900 px-3 text-sm font-semibold text-white dark:bg-white dark:text-stone-900"
                >
                  Navigate
                </a>
                <a
                  href={`tel:${order.contact_phone}`}
                  className="flex min-h-12 items-center justify-center rounded-xl border border-stone-300 px-3 text-sm font-semibold dark:border-stone-700"
                >
                  Call customer
                </a>
              </div>

              {order.status === 'out_for_delivery' && (
                <div className="mt-2">
                  <button
                    type="button"
                    disabled={busyId === order.id}
                    onClick={() => markDelivered(order)}
                    className="min-h-14 w-full rounded-xl bg-brand-600 px-3 text-base font-bold text-white disabled:opacity-50"
                  >
                    {busyId === order.id ? 'Saving…' : 'Delivered'}
                  </button>
                  {/* Proof-of-delivery photos are modelled end to end — the
                      orders.delivery_photo_url column and the status API's
                      deliveryPhotoUrl field — but capture needs an object store
                      (Supabase Storage or S3) that this deployment does not yet
                      configure, so no upload control is shown. Wiring one up
                      means uploading here and passing the resulting URL to
                      markDelivered, which already accepts it. */}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {done.length > 0 && (
        <section className="mt-8">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-600 dark:text-stone-400">
            Delivered today ({done.length})
          </h2>
          <ul className="mt-2 space-y-1 text-sm">
            {done.map((order) => (
              <li key={order.id} className="flex justify-between">
                <span className="font-mono">{order.order_number}</span>
                <span>
                  {order.delivered_at ? timeFmt.format(new Date(order.delivered_at)) : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
