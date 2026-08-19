# Specialty Delivery

A single-item delivery storefront for Medford, Oregon and the surrounding Rogue Valley.
One $5 signature item, ingredient removals, optional drinks, delivered inside an
operator-controlled zone.

The whole design follows from one constraint: **there is exactly one item on the menu.**
There is no menu browser, no cart page, no search, no modifier pricing. Address, quantity,
removals, pay — one scroll, one page.

## Quick start

```bash
cp .env.example .env.local        # DATABASE_URL is the only required value
npm install
npm run db:migrate                # applies db/migrations in order
npm run dev
```

Open http://localhost:3000. With no Stripe, geocoding or messaging keys set, the app still
runs end to end: zone checks fall back to the city/ZIP allowlist, notifications log to the
console, and orders are accepted without a charge (development only — production refuses
card orders when Stripe is unconfigured).

### Staff access

Set `ADMIN_BOOTSTRAP_EMAILS` to your email, sign in at `/signin`, then visit `/admin`.
After that, add staff to the `operators` table with a role of `admin`, `kitchen` or
`driver`. Accounts and the admin both need `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_ANON_KEY`; ordering as a guest does not.

## Tests

```bash
npm test                                          # unit tests only
DATABASE_URL=postgresql://... npm test            # adds the integration suite
```

The integration suite truncates orders and customers, so point it at a throwaway database.

## Layout

| Path | What lives there |
| --- | --- |
| `db/migrations/` | Schema and seed data. Applied in filename order. |
| `src/lib/pricing.ts` | The pricing engine. Pure, no I/O. |
| `src/lib/zone.ts` | Zone matching: polygons, ZIP/city allowlists, radius fallback. Pure. |
| `src/lib/hours.ts` | Opening hours, scheduling slots, ETA windows. Pure, timezone-aware. |
| `src/lib/orders.ts` | Quote resolution and audited status transitions. |
| `src/lib/checkout.ts` | Idempotent order placement. |
| `src/lib/coupons.ts` | Generic coupon engine. |
| `src/lib/referrals.ts` | Referral program, layered on coupons. |
| `src/app/` | Storefront, order tracker, account, admin. |

### Why the engines are pure

`priceOrder`, `matchZone` and the hours functions take plain data and return plain data.
The live quote the customer sees, the amount sent to Stripe, and the totals written to the
order row all call the same `resolveQuote`. There is no second implementation that can
drift, and the tricky parts — DST, windows that run past midnight, discount ordering,
polygon containment — are unit-testable without a database.

## Things worth knowing before you change anything

**Money is integer cents everywhere.** No floats, ever.

**Nothing is priced from the client.** The checkout endpoint re-prices the whole order
server-side and charges that. The request body's numbers are ignored.

**Orders are marked paid by the Stripe webhook, never by the browser.** A success redirect
proves nothing — the tab can close, the redirect can fail, the URL can be forged.

**Order submission is idempotent.** The client mints an idempotency key tied to the cart
contents; a double tap reuses it and a unique index collapses the two into one order. A
genuine edit mints a new key. Stripe gets the same key, so it cannot create two sessions.

**Operator settings are data, not code.** Fees, minimums, hours, the ingredient list, zone
toggles and the "closed now" kill switch all live in the database. See `DECISIONS.md`.

**Removals are the thing the kitchen must not miss.** On the board and the printed ticket
they are the largest, highest-contrast text on the card. Do not shrink them to fit.

**Address snapshots are deliberate.** Orders copy the delivery address rather than pointing
at a saved one, so editing a saved address never rewrites where a past order went.

## Failure modes that are handled

| Failure | Behaviour |
| --- | --- |
| Geocoding provider down or unset | Falls back to the city/ZIP allowlist and marks the result `degraded`. Ordering continues. |
| Payment declined | Order stays `pending_payment` so the customer retries the same order; the reason is logged. |
| Checkout abandoned | Stripe's session expiry cancels the order and releases the coupon it was holding. |
| SMS send fails | Falls back to email. Every attempt — sent, failed or skipped — is logged in `notifications`. |
| Drink sells out mid-order | Dropped from the total and the checkout is refused with a message, never silently charged. |
| Two identical submits at once | The unique index settles it; one order, one charge. |
| Database unreachable at build | The connection is lazy, so `next build` works without `DATABASE_URL`. |

## Deployment

Vercel plus any Postgres. Set the environment variables from `.env.example`, point the
Stripe webhook at `/api/webhooks/stripe` (`checkout.session.completed`,
`payment_intent.succeeded`, `payment_intent.payment_failed`, `checkout.session.expired`,
`charge.refunded`), and run `npm run db:migrate` against production.

`vercel.json` schedules `/api/cron/settle-referrals` daily at 09:00 UTC — roughly 2am in
Medford, so it lands well outside service hours. That sweep is what actually pays referral
rewards, because they come due when a refund window elapses, usually with no request in
flight. It is idempotent, so running it more often is safe.

Daily rather than hourly because Vercel's Hobby plan only permits daily crons. The cost is
payout latency: a reward becomes due 24 hours after delivery and is paid at the next
sweep, so a referrer waits up to 24 hours beyond that. If you move to Pro, `0 * * * *`
narrows the wait to an hour.

## Accessibility

Ingredient checkboxes are real `<input type="checkbox">` elements with real labels.
Removal state is carried by text ("Removed") and strikethrough, never by colour alone.
Targets are at least 44px, focus is always visible, and live regions announce totals,
coupon results and status changes. Tested against a 375px viewport.

## Out of scope — but not for you

The app does not make any of this legal. Before a real launch: Oregon food handler cards,
a licensed commercial kitchen or commissary, Jackson County Environmental Public Health
licensing, a City of Medford business license, commercial auto and general liability
insurance for delivery, and an LLC or similar entity for the Stripe account. Verify all of
it with the county and city directly — requirements change.
