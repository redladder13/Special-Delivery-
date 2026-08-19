import { redirect } from 'next/navigation';
import { getCurrentCustomer } from '@/lib/auth';
import { getOrderHistory, getSavedAddresses, getSavedCards } from '@/lib/account';
import { getReferralDashboard } from '@/lib/referrals';
import { getSettings } from '@/lib/settings';
import { formatCents } from '@/lib/money';
import { STATUS_LABELS, type OrderStatus } from '@/lib/types';
import { addAddress, saveProfile } from './actions';
import DeleteButton from '@/components/DeleteButton';
import ReferralShare from '@/components/ReferralShare';

export const dynamic = 'force-dynamic';

const card =
  'rounded-2xl border border-stone-200 bg-white p-4 dark:border-stone-800 dark:bg-stone-900';
const field =
  'mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-base dark:border-stone-700 dark:bg-stone-950';

export default async function AccountPage() {
  const customer = await getCurrentCustomer().catch(() => null);
  if (!customer) redirect('/signin?next=/account');

  const origin = (process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  const [orders, addresses, cards, referrals, settings] = await Promise.all([
    getOrderHistory(customer.id),
    getSavedAddresses(customer.id),
    getSavedCards(customer.id),
    getReferralDashboard(customer.id, origin),
    getSettings(),
  ]);

  return (
    <main id="main" className="mx-auto max-w-2xl space-y-6 px-4 py-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Your account</h1>
        <a href="/" className="text-sm font-medium underline">Order</a>
      </div>

      {/* --- Referrals ---------------------------------------------------- */}
      <section className={card}>
        <h2 className="text-lg font-semibold">Refer a friend</h2>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
          Your friend gets a welcome offer. You earn a free item once their first order has
          been delivered and settled — about {settings.refund_window_hours} hours later.
        </p>

        {referrals.link && referrals.code ? (
          <ReferralShare code={referrals.code} link={referrals.link} />
        ) : (
          <p className="mt-3 text-sm">Your referral code is being set up.</p>
        )}

        <dl className="mt-4 grid grid-cols-3 gap-3 text-center">
          {[
            ['Pending', referrals.pending],
            ['Completed', referrals.rewarded],
            ['Coupons earned', referrals.couponsEarned.length],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-xl bg-stone-100 p-3 dark:bg-stone-800">
              <dt className="text-xs uppercase tracking-wide text-stone-600 dark:text-stone-400">
                {label}
              </dt>
              <dd className="mt-1 text-xl font-bold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>

        {referrals.couponsEarned.length > 0 && (
          <ul className="mt-4 space-y-2 text-sm">
            {referrals.couponsEarned.map((coupon) => {
              const spent =
                coupon.max_uses_total != null && coupon.times_used >= coupon.max_uses_total;
              return (
                <li
                  key={coupon.code}
                  className="flex items-center justify-between rounded-xl border border-stone-200 p-2 dark:border-stone-700"
                >
                  <span className="font-mono font-semibold">{coupon.code}</span>
                  <span className="text-stone-600 dark:text-stone-400">
                    {spent
                      ? 'Used'
                      : coupon.valid_until
                        ? `Expires ${new Date(coupon.valid_until).toLocaleDateString('en-US')}`
                        : 'No expiry'}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* --- Order history ------------------------------------------------ */}
      <section className={card}>
        <h2 className="text-lg font-semibold">Your orders</h2>
        {orders.length === 0 && (
          <p className="mt-2 text-sm text-stone-600 dark:text-stone-400">
            No orders yet.
          </p>
        )}
        <ul className="mt-3 space-y-2">
          {orders.map((order) => (
            <li key={order.id} className="rounded-xl border border-stone-200 p-3 dark:border-stone-700">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-mono text-sm font-semibold">{order.order_number}</p>
                  <p className="text-sm text-stone-600 dark:text-stone-400">
                    {new Date(order.created_at).toLocaleDateString('en-US')} ·{' '}
                    {STATUS_LABELS[order.status as OrderStatus] ?? order.status}
                  </p>
                  <p className="mt-1 text-sm">{order.item_summary}</p>
                </div>
                <p className="tabular-nums font-semibold">{formatCents(order.total_cents)}</p>
              </div>
              <div className="mt-2 flex gap-2">
                {/* Reorder keeps the previous removals, which is the whole point. */}
                <a
                  href={`/?reorder=${order.order_number}`}
                  className="min-h-11 flex-1 rounded-xl bg-brand-600 px-3 py-2 text-center text-sm font-semibold text-white"
                >
                  Order this again
                </a>
                <a
                  href={`/order/${order.order_number}`}
                  className="min-h-11 rounded-xl border border-stone-300 px-3 py-2 text-sm font-semibold dark:border-stone-700"
                >
                  Details
                </a>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* --- Profile ------------------------------------------------------- */}
      <form action={saveProfile} className={card}>
        <h2 className="text-lg font-semibold">Your details</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium">
            Name
            <input name="name" defaultValue={customer.name ?? ''} className={field} />
          </label>
          <label className="block text-sm font-medium">
            Mobile number
            <input name="phone" type="tel" defaultValue={customer.phone ?? ''} className={field} />
          </label>
        </div>
        <p className="mt-3 text-sm text-stone-600 dark:text-stone-400">
          {customer.email}
        </p>
        <fieldset className="mt-3">
          <legend className="text-sm font-medium">Order updates</legend>
          <label className="mt-2 flex items-center gap-2 text-sm">
            <input type="checkbox" name="sms_opt_out" defaultChecked={customer.sms_opt_out} className="h-5 w-5" />
            Do not text me order updates
          </label>
          <label className="mt-1 flex items-center gap-2 text-sm">
            <input type="checkbox" name="email_opt_out" defaultChecked={customer.email_opt_out} className="h-5 w-5" />
            Do not email me order updates
          </label>
        </fieldset>
        <button type="submit" className="mt-4 min-h-11 rounded-xl bg-brand-600 px-4 font-semibold text-white">
          Save
        </button>
      </form>

      {/* --- Addresses ----------------------------------------------------- */}
      <section className={card}>
        <h2 className="text-lg font-semibold">Saved addresses</h2>
        <ul className="mt-3 space-y-2">
          {addresses.map((addr) => (
            <li
              key={addr.id}
              className="flex items-start justify-between gap-3 rounded-xl border border-stone-200 p-3 dark:border-stone-700"
            >
              <div>
                <p className="font-medium">
                  {addr.nickname ?? addr.line1}
                  {addr.is_default && (
                    <span className="ml-2 rounded bg-stone-200 px-1.5 py-0.5 text-xs font-semibold uppercase dark:bg-stone-700">
                      Default
                    </span>
                  )}
                </p>
                <p className="text-sm text-stone-600 dark:text-stone-400">
                  {addr.line1}{addr.line2 ? `, ${addr.line2}` : ''}, {addr.city}, {addr.state} {addr.postal_code}
                </p>
                {addr.delivery_notes && (
                  <p className="text-sm text-stone-600 dark:text-stone-400">{addr.delivery_notes}</p>
                )}
              </div>
              <DeleteButton id={addr.id} kind="address" label={addr.nickname ?? addr.line1} />
            </li>
          ))}
        </ul>

        <form action={addAddress} className="mt-4 grid gap-3 border-t border-stone-200 pt-4 sm:grid-cols-2 dark:border-stone-700">
          <label className="block text-sm font-medium">
            Nickname
            <input name="nickname" placeholder="Home" className={field} />
          </label>
          <label className="block text-sm font-medium">
            Street address
            <input name="line1" required autoComplete="address-line1" className={field} />
          </label>
          <label className="block text-sm font-medium">
            Apartment / unit
            <input name="line2" autoComplete="address-line2" className={field} />
          </label>
          <label className="block text-sm font-medium">
            City
            <input name="city" required autoComplete="address-level2" className={field} />
          </label>
          <label className="block text-sm font-medium">
            State
            <input name="state" defaultValue="OR" maxLength={2} className={field} />
          </label>
          <label className="block text-sm font-medium">
            ZIP
            <input name="postal_code" required inputMode="numeric" autoComplete="postal-code" className={field} />
          </label>
          <label className="block text-sm font-medium sm:col-span-2">
            Delivery notes
            <input name="delivery_notes" placeholder="Gate code 1234, leave at door" className={field} />
          </label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="is_default" className="h-5 w-5" />
            Make this my default
          </label>
          <button type="submit" className="min-h-11 rounded-xl bg-brand-600 px-4 font-semibold text-white sm:col-span-2">
            Add address
          </button>
        </form>
      </section>

      {/* --- Cards --------------------------------------------------------- */}
      <section className={card}>
        <h2 className="text-lg font-semibold">Saved cards</h2>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
          Cards are held by Stripe. We only ever store the brand and last four digits.
        </p>
        {cards.length === 0 ? (
          <p className="mt-3 text-sm">
            No saved cards yet — the card you use at your next checkout will be offered here.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {cards.map((c) => (
              <li
                key={c.id}
                className="flex items-center justify-between rounded-xl border border-stone-200 p-3 dark:border-stone-700"
              >
                <span>
                  {c.brand?.toUpperCase()} ···· {c.last4}
                  <span className="ml-2 text-sm text-stone-600 dark:text-stone-400">
                    {String(c.exp_month).padStart(2, '0')}/{c.exp_year}
                  </span>
                </span>
                <DeleteButton id={c.id} kind="card" label={`card ending ${c.last4}`} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
