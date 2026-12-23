# Launch checklist — Special Delivery

Single-item delivery storefront: signature pizza-taco $5.00, sodas $2.00,
water $1.50, delivery $5.00 flat, no order minimum. All prices/zones/hours
are editable in `/admin/settings` after launch — no deploy needed.

## 1. Accounts you need
- [ ] Supabase project (Postgres + Auth) — or any Postgres + Supabase Auth
- [ ] Stripe account (live mode) for card payments
- [ ] Vercel project (deploy + daily cron in `vercel.json`)
- [ ] Optional: Twilio (SMS), Resend (email), Google Maps or Mapbox (geocoding)

## 2. Environment variables (Vercel → Settings → Environment Variables)
Required:
- [ ] `DATABASE_URL` — Supabase transaction-pooler URL
- [ ] `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- [ ] `ADMIN_BOOTSTRAP_EMAILS` — your email (comma-separated); remove after operators exist
- [ ] `ADMIN_PASSWORD` — staff admin passcode (sign in at `/signin` → "Staff admin";
      works even if Supabase Auth is down; rotating it signs out all admins)
- [ ] `STRIPE_SECRET_KEY` — live key in production: `sk_live_...` (classic) or
      `rk_live_...` (full-access restricted key — what Stripe's dashboard now
      creates via Developers → API keys → Create secret key → "I'm building
      my own integration" → Full access). Test keys (`sk_test_`/`rk_test_`)
      are refused in production.
- [ ] `STRIPE_WEBHOOK_SECRET` — from the webhook endpoint in step 4 (orders stay
      `pending_payment` and invisible to the kitchen without it)
- [ ] `NEXT_PUBLIC_SITE_URL` — real https origin, NOT localhost
- [ ] `CRON_SECRET` — long random string (Vercel sends it as Bearer automatically)
- [ ] `IP_HASH_SALT` — long random string, unique per environment

Optional (app degrades gracefully without them):
- [ ] `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` (SMS; else email/console log)
- [ ] `RESEND_API_KEY`, `NOTIFICATION_FROM_EMAIL` (verify the sending domain in Resend)
- [ ] `GOOGLE_MAPS_API_KEY` or `MAPBOX_ACCESS_TOKEN` (else city/ZIP zone check only;
      set `geocoding_provider` in /admin/settings to match)

Never set `ALLOW_UNPAID_ORDERS` in production — it is a local-dev switch only.

## 3. Database
```bash
DATABASE_URL=<pooler-url> npm run db:migrate
```
- [ ] Applies `db/migrations/0001`–`0009` in order (schema, seed menu/zones/hours,
      drink lineup/prices, tracking tokens). Safe to re-run; applied files are skipped.
- [ ] Verify seed: signature item $5 (tortilla, BBQ sauce, mozzarella, cheddar,
      chicken, bacon, pineapple, red onion), Coke/Mountain Dew/Dr Pepper/Sprite
      $2, Water $1.50, delivery $5, no minimum.

## 4. Supabase Auth settings
- [ ] Authentication → Providers → Email: **Confirm email ON** (guest order
      history is claimed by matching email, so unconfirmed sign-ups must not work)
- [ ] Authentication → URL Configuration: Site URL = your production origin;
      Redirect URLs include `https://<your-domain>/auth/callback`

## 5. Stripe
- [ ] Webhook endpoint: `https://<your-domain>/api/webhooks/stripe`
      Events: `checkout.session.completed`, `payment_intent.succeeded`,
      `payment_intent.payment_failed`, `checkout.session.expired`, `charge.refunded`
- [ ] Copy the endpoint's signing secret into `STRIPE_WEBHOOK_SECRET`, redeploy
- [ ] Enable Apple Pay / Google Pay in Stripe Checkout settings (optional)

## 6. Deploy
- [ ] Push to GitHub, import repo in Vercel, set env vars above, deploy
- [ ] Confirm the daily cron `/api/cron/settle-referrals` appears in Vercel → Cron Jobs
- [ ] Point your domain at the Vercel project; update `NEXT_PUBLIC_SITE_URL` + Supabase URLs

## 7. Admin bootstrap
- [ ] Sign in at `/signin` → "Staff admin" with the `ADMIN_PASSWORD` passcode
      (or with an `ADMIN_BOOTSTRAP_EMAILS` Supabase account)
- [ ] Open `/admin` — you are admin. Add staff rows to the `operators` table
      (`admin` / `kitchen` / `driver`) in Supabase, then clear `ADMIN_BOOTSTRAP_EMAILS`
- [ ] In `/admin/settings`: business/dish name + blurb, hours, delivery zones on/off,
      fees, closed-now switch off, drink stock, ingredient removals

## 8. Test order walkthrough (Stripe test mode first, then one live $ order)
- [ ] Storefront loads, address in zone accepted, out-of-zone refused
- [ ] Build order: 1 signature (try a removal) + 1 soda → total $5 + $2 + $5 delivery = $12 (+tip)
- [ ] Pay with Stripe test card `4242 4242 4242 4242` → lands on tracker via token link
- [ ] Order appears on `/admin` board as received/paid; ticket prints removals large
- [ ] Move it in_kitchen → out_for_delivery → delivered; tracker updates; SMS/email arrives
- [ ] Place a second order and cancel from the tracker → refund appears in Stripe
- [ ] Repeat one real order in live mode and refund it

## 9. Legal/ops before real launch (not handled by the app)
- [ ] Oregon food handler cards; licensed commercial kitchen/commissary
- [ ] Jackson County Environmental Public Health licensing; City of Medford business license
- [ ] Commercial auto + general liability insurance for delivery
- [ ] Entity (LLC etc.) + bank account for Stripe payouts

## Known limits
- Proof-of-delivery photo capture not built (needs object storage).
- Saved cards are offered by Stripe Checkout; no one-tap in-page charge.
- Referral rewards settle on the daily cron (up to ~24h after the refund window).
