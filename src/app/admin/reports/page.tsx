import { requireOperator } from '@/lib/auth';
import {
  getCouponCost, getDailyReport, getReferralStats, getTopRemovals, getWaitlistDemand,
} from '@/lib/admin';
import { formatCents } from '@/lib/money';

export const dynamic = 'force-dynamic';

const card =
  'rounded-2xl border border-stone-200 bg-white p-4 dark:border-stone-800 dark:bg-stone-900';

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOperator(['admin']);
  const params = await searchParams;
  const days = Math.min(365, Math.max(1, Number(params.days) || 30));

  const [daily, removals, couponCost, referrals, demand] = await Promise.all([
    getDailyReport(days),
    getTopRemovals(days),
    getCouponCost(days),
    getReferralStats(),
    getWaitlistDemand(),
  ]);

  const totals = daily.reduce(
    (acc, row) => ({
      orders: acc.orders + row.orders,
      gross: acc.gross + row.gross_cents,
      discount: acc.discount + row.discount_cents,
      tips: acc.tips + row.tips_cents,
    }),
    { orders: 0, gross: 0, discount: 0, tips: 0 },
  );

  // "Conversion" here means: of the referrals sent, how many turned into a
  // delivered first order that we actually paid out on.
  const conversion =
    referrals.total > 0 ? Math.round((referrals.rewarded / referrals.total) * 100) : 0;

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-3 py-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Reports</h1>
        <nav aria-label="Report period" className="flex gap-2 text-sm">
          {[7, 30, 90].map((option) => (
            <a
              key={option}
              href={`/admin/reports?days=${option}`}
              aria-current={days === option ? 'page' : undefined}
              className={`rounded-lg px-3 py-1.5 ring-1 ${
                days === option ? 'bg-brand-600 text-white ring-brand-600' : 'ring-stone-300 dark:ring-stone-700'
              }`}
            >
              {option} days
            </a>
          ))}
        </nav>
      </div>

      <section className={card}>
        <h2 className="text-lg font-semibold">Last {days} days</h2>
        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ['Orders', String(totals.orders)],
            ['Revenue', formatCents(totals.gross)],
            ['Discounts', formatCents(totals.discount)],
            ['Tips', formatCents(totals.tips)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl bg-stone-100 p-3 dark:bg-stone-800">
              <dt className="text-xs uppercase tracking-wide text-stone-600 dark:text-stone-400">
                {label}
              </dt>
              <dd className="mt-1 text-xl font-bold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={card}>
        <h2 className="text-lg font-semibold">Daily</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Orders and revenue by day</caption>
            <thead>
              <tr className="border-b border-stone-200 dark:border-stone-700">
                <th scope="col" className="py-1 pr-3">Date</th>
                <th scope="col" className="py-1 pr-3">Orders</th>
                <th scope="col" className="py-1 pr-3">Revenue</th>
                <th scope="col" className="py-1 pr-3">Discounts</th>
                <th scope="col" className="py-1">Tips</th>
              </tr>
            </thead>
            <tbody>
              {daily.length === 0 && (
                <tr><td colSpan={5} className="py-3 text-stone-500">No paid orders yet.</td></tr>
              )}
              {daily.map((row) => (
                <tr key={row.date} className="border-b border-stone-100 dark:border-stone-800">
                  <td className="py-1 pr-3">{row.date}</td>
                  <td className="py-1 pr-3 tabular-nums">{row.orders}</td>
                  <td className="py-1 pr-3 tabular-nums">{formatCents(row.gross_cents)}</td>
                  <td className="py-1 pr-3 tabular-nums">{formatCents(row.discount_cents)}</td>
                  <td className="py-1 tabular-nums">{formatCents(row.tips_cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={card}>
        <h2 className="text-lg font-semibold">Most-removed ingredients</h2>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
          If something tops this list every week, it is a recipe decision, not a preference.
        </p>
        <ol className="mt-3 space-y-1 text-sm">
          {removals.length === 0 && <li className="text-stone-500">No removals recorded yet.</li>}
          {removals.map((row) => (
            <li key={row.name} className="flex justify-between">
              <span>{row.name}</span>
              <span className="tabular-nums">{row.count}</span>
            </li>
          ))}
        </ol>
      </section>

      <div className="grid gap-6 sm:grid-cols-2">
        <section className={card}>
          <h2 className="text-lg font-semibold">Coupon cost</h2>
          <p className="mt-2 text-3xl font-bold tabular-nums">
            {formatCents(couponCost.cost_cents)}
          </p>
          <p className="text-sm text-stone-600 dark:text-stone-400">
            across {couponCost.redemptions} redemption{couponCost.redemptions === 1 ? '' : 's'}
          </p>
        </section>

        <section className={card}>
          <h2 className="text-lg font-semibold">Referrals</h2>
          <p className="mt-2 text-3xl font-bold tabular-nums">{conversion}%</p>
          <p className="text-sm text-stone-600 dark:text-stone-400">
            converted and paid out ({referrals.rewarded} of {referrals.total})
          </p>
          <p className="mt-2 text-sm">
            {referrals.pending} awaiting a first delivery · {referrals.qualified} waiting on the
            daily reward cap
          </p>
        </section>
      </div>

      <section className={card}>
        <h2 className="text-lg font-semibold">Where people want us next</h2>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
          Out-of-zone addresses that left an email.
        </p>
        <ol className="mt-3 space-y-1 text-sm">
          {demand.length === 0 && <li className="text-stone-500">Nothing captured yet.</li>}
          {demand.map((row) => (
            <li key={row.city} className="flex justify-between">
              <span>{row.city}</span>
              <span className="tabular-nums">{row.count}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
