'use client';

import { useState } from 'react';
import type { ValidatedAddress } from './types';

/**
 * Step one of the order, deliberately before anything else: if we cannot
 * deliver to this address, the customer should find out in one interaction
 * rather than after building an order.
 *
 * An out-of-zone answer is never a dead end — it becomes an email capture.
 */
export default function AddressGate({
  onResolved,
  savedAddresses,
}: {
  onResolved: (address: ValidatedAddress) => void;
  savedAddresses: {
    id: string; nickname: string | null; line1: string; line2: string | null;
    city: string; state: string; postal_code: string; delivery_notes: string | null;
  }[];
}) {
  const [query, setQuery] = useState('');
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<
    | null
    | { kind: 'outside'; city: string | null; postalCode: string | null }
    | { kind: 'notfound'; message: string }
    | { kind: 'error'; message: string }
  >(null);
  const [waitlistEmail, setWaitlistEmail] = useState('');
  const [waitlisted, setWaitlisted] = useState(false);

  async function check(event: React.FormEvent) {
    event.preventDefault();
    if (query.trim().length < 3 || checking) return;

    setChecking(true);
    setResult(null);
    try {
      const res = await fetch('/api/address', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
      });
      const json = await res.json();
      if (!json.ok) {
        setResult({ kind: 'error', message: json.error?.message ?? 'Could not check that address.' });
        return;
      }

      const d = json.data;
      if (!d.found) {
        setResult({ kind: 'notfound', message: d.message });
        return;
      }
      if (!d.deliverable) {
        setResult({ kind: 'outside', city: d.city, postalCode: d.postalCode });
        return;
      }

      onResolved({
        line1: d.line1 ?? query,
        line2: null,
        city: d.city ?? '',
        state: d.state ?? 'OR',
        postal_code: d.postalCode ?? '',
        lat: d.lat,
        lng: d.lng,
        delivery_notes: null,
        zoneName: d.zoneName,
        etaMinutes: d.etaMinutes,
        degraded: d.degraded,
        raw: query,
      });
    } catch {
      setResult({ kind: 'error', message: 'Network problem. Please try again.' });
    } finally {
      setChecking(false);
    }
  }

  async function joinWaitlist(event: React.FormEvent) {
    event.preventDefault();
    if (!waitlistEmail.trim()) return;
    const outside = result?.kind === 'outside' ? result : null;
    await fetch('/api/waitlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: waitlistEmail,
        raw_address: query,
        city: outside?.city ?? null,
        postal_code: outside?.postalCode ?? null,
      }),
    });
    setWaitlisted(true);
  }

  return (
    <section aria-labelledby="address-heading" className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-800">
      <h2 id="address-heading" className="text-lg font-semibold">
        Where are we delivering?
      </h2>
      <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
        We check your address first, so you never build an order we cannot deliver.
      </p>

      {savedAddresses.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-medium">Saved addresses</p>
          <ul className="mt-2 space-y-2">
            {savedAddresses.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() =>
                    onResolved({
                      line1: a.line1, line2: a.line2, city: a.city, state: a.state,
                      postal_code: a.postal_code, lat: null, lng: null,
                      delivery_notes: a.delivery_notes, zoneName: null, etaMinutes: null,
                      degraded: true, raw: `${a.line1}, ${a.city}, ${a.state} ${a.postal_code}`,
                    })
                  }
                  className="w-full rounded-xl border border-stone-200 px-4 py-3 text-left text-sm hover:border-brand-500 dark:border-stone-700"
                >
                  <span className="font-medium">{a.nickname ?? a.line1}</span>
                  <span className="block text-stone-500 dark:text-stone-400">
                    {a.line1}, {a.city}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <form onSubmit={check} className="mt-4">
        <label htmlFor="address-query" className="block text-sm font-medium">
          Delivery address
        </label>
        <input
          id="address-query"
          name="address"
          type="text"
          autoComplete="street-address"
          inputMode="text"
          enterKeyHint="search"
          placeholder="123 Main St, Medford, OR 97501"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-describedby="address-help"
          className="mt-1 w-full rounded-xl border border-stone-300 px-4 py-3 text-base dark:border-stone-700 dark:bg-stone-950"
        />
        <p id="address-help" className="mt-1 text-xs text-stone-500 dark:text-stone-400">
          Include the ZIP code so we can match your neighbourhood.
        </p>
        <button
          type="submit"
          disabled={checking || query.trim().length < 3}
          className="mt-3 w-full rounded-xl bg-brand-600 px-4 py-3 text-base font-semibold text-white disabled:opacity-50"
        >
          {checking ? 'Checking…' : 'Check my address'}
        </button>
      </form>

      <div aria-live="polite" className="mt-4">
        {result?.kind === 'notfound' && (
          <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-950 dark:text-amber-100 dark:ring-amber-900">
            {result.message}
          </p>
        )}
        {result?.kind === 'error' && (
          <p className="rounded-xl bg-red-50 p-3 text-sm text-red-900 ring-1 ring-red-200 dark:bg-red-950 dark:text-red-100 dark:ring-red-900">
            {result.message}
          </p>
        )}
        {result?.kind === 'outside' && !waitlisted && (
          <div className="rounded-xl bg-stone-100 p-4 dark:bg-stone-800">
            <p className="text-sm font-medium">We do not deliver there yet.</p>
            <p className="mt-1 text-sm text-stone-600 dark:text-stone-300">
              Leave your email and we will tell you the day we reach your area.
            </p>
            <form onSubmit={joinWaitlist} className="mt-3 flex gap-2">
              <label htmlFor="waitlist-email" className="sr-only">
                Email address
              </label>
              <input
                id="waitlist-email"
                type="email"
                required
                autoComplete="email"
                placeholder="you@example.com"
                value={waitlistEmail}
                onChange={(e) => setWaitlistEmail(e.target.value)}
                className="min-w-0 flex-1 rounded-xl border border-stone-300 px-3 py-2 text-base dark:border-stone-700 dark:bg-stone-950"
              />
              <button
                type="submit"
                className="rounded-xl bg-stone-900 px-4 py-2 text-sm font-semibold text-white dark:bg-white dark:text-stone-900"
              >
                Notify me
              </button>
            </form>
          </div>
        )}
        {waitlisted && (
          <p className="rounded-xl bg-green-50 p-3 text-sm text-green-900 ring-1 ring-green-200 dark:bg-green-950 dark:text-green-100 dark:ring-green-900">
            Thanks — we will be in touch when we deliver to your area.
          </p>
        )}
      </div>
    </section>
  );
}
