# Special Delivery — finish steps to take real orders
Live: https://special-delivery-snowy.vercel.app
Verified 2026-12-22 ~11:20 PM PT: storefront 200, menu (Bacon/Red onion in, Pepsi/Root beer out),
Medford address deliverable (35 min ETA), out-of-zone refused, quote 1 signature = $5 + $5 delivery = $10,
admin Staff passcode login working. Card checkout currently shows "Card payments are not available right now."
(no Stripe keys yet — by design, no orphan orders). Cash on delivery is OFF.

## A. Stripe (the money step) — ~10 min, Jacob or brother
Whose Stripe account receives payouts is a decision: brother's dish, so likely brother's
account/entity/bank, or Jacob's. Do not paste secret keys in chat — paste only into Vercel.
1. https://dashboard.stripe.com — sign in / create account, complete activation
   (business info + bank for payouts). Toggle OFF "Test mode" (live).
2. Developers → API keys: https://dashboard.stripe.com/apikeys
   Create secret key → "I'm building my own integration" → Full access →
   name it → Create key. New Stripe accounts get an `rk_live_...`
   (full-access restricted) key this way, not a classic `sk_live_...` —
   either is correct; the app accepts both in production. Copy it
   immediately (shown once).
3. Vercel: https://vercel.com/redladder13s-projects/special-delivery/settings/environment-variables
   Add STRIPE_SECRET_KEY = that key, Production. Save.
4. Stripe webhook: https://dashboard.stripe.com/webhooks → Add endpoint
   URL: https://special-delivery-snowy.vercel.app/api/webhooks/stripe
   Events: checkout.session.completed, payment_intent.succeeded,
   payment_intent.payment_failed, checkout.session.expired, charge.refunded
   Create, then Reveal signing secret (whsec_...).
5. Vercel env: add STRIPE_WEBHOOK_SECRET = whsec_..., Production. Save.
6. Vercel → Deployments → latest → ⋯ → Redeploy.
7. Test: order 1 signature + soda to a Medford address, pay with a real card,
   confirm order lands on /admin board as paid, then cancel/refund from tracker.
   (Test keys are refused in production by the app, so live test + refund is the path.)

## B. Supabase customer sign-in fix — ~5 min
Guest ordering works without this; only customer email accounts are broken.
1. https://supabase.com/dashboard/project/dgrycjrpvhevlsptczrg/settings/api
2. Copy Project URL and the FULL anon/public key.
3. Vercel env (same page as above): set
   NEXT_PUBLIC_SUPABASE_URL = https://dgrycjrpvhevlsptczrg.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY = full key. Save, redeploy.
4. Supabase Auth → URL Configuration: Site URL https://special-delivery-snowy.vercel.app,
   Redirect URL https://special-delivery-snowy.vercel.app/auth/callback
   Auth → Providers → Email: Confirm email ON.

## C. Decisions (admin settings, no deploy)
- Hours seeded: Sun 12–8, Mon–Thu 11–9, Fri–Sat 11–10. Confirm/change in /admin/settings.
  Note: site currently says closed, order-ahead slots from Wed 11 AM.
- Zones seeded ON: Medford, Central Point, Phoenix, Talent, Ashland, Jacksonville,
  White City, Eagle Point, Gold Hill, Rogue River, Shady Cove, Applegate Valley.
  Turn off towns you won't drive to (Ashland/Shady Cove are 55–60 min ETAs).
- Cash on delivery: OFF. Turning it on lets orders flow before Stripe is done,
  but driver collects cash — decide.
- Dish name "The Signature" / $5, sodas $2, water $1.50, delivery $5, no minimum, tips on.
- Notifications: no Twilio/Resend keys — order confirmations log to console only,
  customers get tracker link on screen but no SMS/email. Add later if wanted.
- NEXT_PUBLIC_SITE_URL is set in Vercel; if a custom domain is bought, update it + Supabase URLs.
- Cron: daily referral settle in vercel.json; confirm in Vercel → Cron Jobs after redeploy.

## D. Legal/ops before real launch
Oregon food handler cards, licensed kitchen/commissary, Jackson County health licensing,
Medford business license, delivery auto + liability insurance, entity/bank for payouts.
