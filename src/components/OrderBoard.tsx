'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { formatCents } from '@/lib/money';
import type { BoardOrder } from '@/lib/admin';
import type { OrderStatus } from '@/lib/types';

/**
 * The live kitchen board.
 *
 * The brief is blunt about the failure mode here: "NO ONIONS" must be
 * impossible to skim past. Removals are therefore the largest, highest
 * contrast text on the card — bigger than the customer's name, bigger than
 * the total — and they are never the same size as ordinary detail.
 *
 * Polls every 10 seconds and plays a sound when a genuinely new order lands.
 */

const COLUMNS: { status: OrderStatus; label: string; next: OrderStatus | null; cta: string }[] = [
  { status: 'received', label: 'New', next: 'in_kitchen', cta: 'Start cooking' },
  { status: 'in_kitchen', label: 'In the kitchen', next: 'out_for_delivery', cta: 'Send out' },
  { status: 'out_for_delivery', label: 'Out for delivery', next: 'delivered', cta: 'Mark delivered' },
];

export default function OrderBoard({
  initialOrders,
  timezone,
  closedNow,
}: {
  initialOrders: BoardOrder[];
  timezone: string;
  closedNow: boolean;
}) {
  const [orders, setOrders] = useState(initialOrders);
  const [soundOn, setSoundOn] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const knownIds = useRef(new Set(initialOrders.map((o) => o.id)));

  const alert = useCallback(() => {
    if (!soundOn) return;
    try {
      // A short tone via WebAudio — no asset to load, and it works on a phone
      // sitting on a counter as long as the tab has been interacted with.
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
      osc.start();
      osc.stop(ctx.currentTime + 0.62);
      osc.onended = () => ctx.close();
    } catch {
      // Audio is a nice-to-have; the visual banner is the real signal.
    }
  }, [soundOn]);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/orders', { cache: 'no-store' });
      const json = await res.json();
      if (!json.ok) return;

      const next: BoardOrder[] = json.data;
      const fresh = next.filter((o) => o.status === 'received' && !knownIds.current.has(o.id));
      if (fresh.length > 0) alert();
      knownIds.current = new Set(next.map((o) => o.id));
      setOrders(next);
    } catch {
      // Keep the last good board on screen rather than blanking the kitchen.
    }
  }, [alert]);

  useEffect(() => {
    const timer = setInterval(refresh, 10_000);
    return () => clearInterval(timer);
  }, [refresh]);

  async function advance(order: BoardOrder, to: OrderStatus) {
    setBusyId(order.id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/orders/${order.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to }),
      });
      const json = await res.json();
      if (!json.ok) setError(json.error?.message ?? 'Could not update that order.');
      await refresh();
    } catch {
      setError('Network problem. The order was not updated.');
    } finally {
      setBusyId(null);
    }
  }

  const timeFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hour: 'numeric', minute: '2-digit',
  });

  return (
    <div className="mx-auto max-w-4xl px-3 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">
          Live orders{' '}
          <span className="rounded-full bg-brand-600 px-2 py-0.5 text-sm text-white tabular-nums">
            {orders.length}
          </span>
        </h1>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={soundOn}
            onChange={(e) => setSoundOn(e.target.checked)}
            className="h-5 w-5"
          />
          Sound alert for new orders
        </label>
      </div>

      {closedNow && (
        <p className="mt-3 rounded-xl bg-amber-100 p-3 text-sm font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          The shop is switched off — new ASAP orders are being turned away.
        </p>
      )}

      <div aria-live="assertive">
        {error && (
          <p className="mt-3 rounded-xl bg-red-100 p-3 text-sm text-red-900 dark:bg-red-950 dark:text-red-100">
            {error}
          </p>
        )}
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-3">
        {COLUMNS.map((column) => {
          const columnOrders = orders.filter((o) => o.status === column.status);
          return (
            <section key={column.status} aria-labelledby={`col-${column.status}`}>
              <h2
                id={`col-${column.status}`}
                className="sticky top-14 z-[5] bg-inherit py-1 text-sm font-semibold uppercase tracking-wide text-stone-600 dark:text-stone-400"
              >
                {column.label} ({columnOrders.length})
              </h2>
              <ul className="mt-2 space-y-3">
                {columnOrders.length === 0 && (
                  <li className="rounded-xl border border-dashed border-stone-300 p-4 text-sm text-stone-500 dark:border-stone-700">
                    Nothing here.
                  </li>
                )}
                {columnOrders.map((order) => (
                  <li
                    key={order.id}
                    className="rounded-xl border border-stone-300 bg-white p-3 shadow-sm dark:border-stone-700 dark:bg-stone-900"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-sm font-bold">{order.order_number}</p>
                        <p className="text-sm text-stone-600 dark:text-stone-400">
                          {order.contact_name} · {order.address_city}
                          {order.zone_name ? ` (${order.zone_name})` : ''}
                        </p>
                      </div>
                      <div className="text-right text-sm">
                        <p className="tabular-nums">{formatCents(order.total_cents)}</p>
                        {order.payment_method === 'cash' && (
                          <p className="rounded bg-yellow-200 px-1.5 py-0.5 text-xs font-bold uppercase text-yellow-900">
                            Collect cash
                          </p>
                        )}
                      </div>
                    </div>

                    <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                      {order.scheduled_for
                        ? `Scheduled ${timeFmt.format(new Date(order.scheduled_for))}`
                        : `Placed ${timeFmt.format(new Date(order.created_at))}`}
                      {order.eta_window_start && order.eta_window_end
                        ? ` · due ${timeFmt.format(new Date(order.eta_window_start))}–${timeFmt.format(new Date(order.eta_window_end))}`
                        : ''}
                    </p>

                    <ul className="mt-3 space-y-2">
                      {order.items.map((item, index) => (
                        <li key={index} className="border-t border-stone-200 pt-2 dark:border-stone-700">
                          <p className="font-semibold">
                            {item.quantity > 1 ? `${item.quantity} × ` : ''}
                            {item.name_snapshot}
                          </p>
                          {/* The one thing the kitchen must not miss. */}
                          {item.removals.length > 0 && (
                            <p className="mt-1 text-2xl font-black uppercase leading-tight tracking-tight text-red-700 dark:text-red-300">
                              {item.removals.map((r) => `NO ${r}`).join(' · ')}
                            </p>
                          )}
                          {item.special_instructions && (
                            <p className="mt-1 text-base font-semibold">
                              ! {item.special_instructions}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>

                    {order.special_instructions && (
                      <p className="mt-2 rounded-lg bg-yellow-100 p-2 text-base font-bold text-yellow-950 dark:bg-yellow-900 dark:text-yellow-50">
                        {order.special_instructions}
                      </p>
                    )}

                    {order.delivery_notes && (
                      <p className="mt-2 text-sm">
                        <span className="font-medium">Delivery:</span> {order.delivery_notes}
                      </p>
                    )}

                    <div className="mt-3 flex flex-wrap gap-2">
                      {column.next && (
                        <button
                          type="button"
                          disabled={busyId === order.id}
                          onClick={() => advance(order, column.next!)}
                          className="min-h-11 flex-1 rounded-xl bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                        >
                          {busyId === order.id ? 'Working…' : column.cta}
                        </button>
                      )}
                      <a
                        href={`/admin/ticket/${order.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="min-h-11 rounded-xl border border-stone-300 px-3 py-2 text-sm font-semibold leading-7 dark:border-stone-700"
                      >
                        Ticket
                      </a>
                      <a
                        href={`tel:${order.contact_phone}`}
                        className="min-h-11 rounded-xl border border-stone-300 px-3 py-2 text-sm font-semibold leading-7 dark:border-stone-700"
                      >
                        Call
                      </a>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
