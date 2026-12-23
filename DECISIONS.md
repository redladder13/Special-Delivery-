# Open business decisions

Every item the brief marked `[DECIDE]` is implemented as **editable configuration**,
not a hardcoded guess. Each one has a working default so the app runs today, and each
can be changed from `/admin/settings` (or directly in `app_settings` / `zones`) with no
code change and no deploy.

The defaults below are starting points chosen to be safe, not recommendations backed by
your unit economics. Revisit them before launch.

| Decision | Where it lives | Default | Notes |
| --- | --- | --- | --- |
| Drink lineup and prices | `drinks` table | Coke, Mountain Dew, Dr Pepper, Sprite — $2.00 each; Water $1.50 | **Settled.** 12 oz cans, 16.9 oz water; sizes are still assumed. Change any of it in `/admin/settings`. |
| Tipping enabled | `tips_enabled` | on, presets 15/18/20% | Tip is calculated on the **pre-discount** subtotal so a coupon never cuts the driver's tip. |
| Delivery fee | `delivery_fee_cents`, per-zone override | **$5.00 flat — settled.** | Carries a delivery run on its own, since there is no minimum forcing a larger basket. Per-zone fees are supported; the far towns are the ones to raise first. |
| Order minimum | `min_subtotal_cents`, per-zone override | **None — settled.** | One item is a valid order. Watch the margin on single-item runs to the far zones; a per-zone minimum is the tool if it hurts. |
| Free delivery threshold | `free_delivery_over_cents` | 0 (disabled) | Set above 0 to enable. |
| Distance-tiered pricing | per-zone `delivery_fee_cents` | unset | Zones are the tiering mechanism; the farther zones already carry longer ETAs. |
| Orders per time slot | `max_orders_per_slot` | 12 per 15-minute slot | A full slot shows as full and is refused at checkout. |
| Cash on delivery | `cash_on_delivery_enabled` | **off** | When on, cash orders are flagged in loud type on both the board and the driver view. |
| New-customer referral reward | `referral_signup_reward_type` / `_value` | one free item | The alternative is `dollar_off` with a value in cents. |
| Referrer reward | `referral_reward_type` / `_value` | one free item | Paid only after the referred first order is delivered **and** past the refund window. |
| Earned coupon expiry | `coupon_expiry_days` | 90 days | The brief suggested 60–90. |
| Refund window | `refund_window_hours` | 24 hours | Doubles as the referral settlement delay. |
| Tax rate | `tax_rate_bps` | 0 | Oregon has no sales tax. The model keeps tax so an out-of-state expansion needs no migration, and the tax line is hidden from customers whenever the rate is 0. |

## Worth a look before launch

- **The lineup mixes Coca-Cola and PepsiCo products** (Coke and Sprite alongside
  Mountain Dew and Dr Pepper; Pepsi and Root beer came off 2026-12-22). Fine if you are buying cans at retail or through a
  cash-and-carry. If you ever go to a fountain system or a distributor agreement, most of
  those contracts are exclusive and you will have to pick a side.
- **Pineapple and BBQ sauce are the removals to watch.** They are the two most likely to
  come off, and the reporting page ranks removals for exactly this reason — if one tops
  the list every week, that is a recipe decision rather than a preference.

## Decisions taken without being asked

These were not marked `[DECIDE]` but had to be settled to build the thing. Flagging them
because they are reversible and you may disagree.

- **Guest checkout creates a customer record.** It is what carries the phone number, and
  it means a guest who later signs up with the same email inherits their order history
  instead of starting empty.
- **The radius fallback cannot override a switched-off town.** Turning Medford off in the
  admin would otherwise do nothing, since the kitchen sits inside its own service radius.
- **Ingredient removals are snapshotted by name** on the order. Renaming or retiring an
  ingredient must not rewrite what a past ticket said.
- **Retiring an ingredient or drink deactivates it** rather than deleting it, for the
  same reason.
- **Ingredient names are spelled as they will appear to customers** — "Mozzarella cheese",
  "Mountain Dew" — rather than as shorthand. All of them are editable in the admin.
- **The 8" flour tortilla is the non-removable base**, on the same reasoning the brief gave
  for a crust. It still renders, with its wheat/gluten note, but its checkbox is disabled.
- **A returning customer cannot claim a referral.** Referral rewards are for genuinely new
  customers, however they arrived.
- **Shared device or IP flags for review; it never auto-blocks.** Roommates and families
  share both, and wrongly blocking a real customer costs more than a manual look.

## Not built, and why

- **Proof-of-delivery photos.** Modelled end to end (`orders.delivery_photo_url`, and the
  status API accepts `deliveryPhotoUrl`), but capture needs an object store — Supabase
  Storage or S3 — that is not configured here. The driver view has no upload control
  rather than a button that silently discards the photo.
- **Saved-card one-tap payment.** Cards are saved to the Stripe Customer and surfaced in
  the account area, and Stripe Checkout offers them back to a returning customer. A true
  one-tap "charge the saved card without leaving the page" flow would need Payment
  Intents with `off_session` confirmation and its own SCA failure handling.
