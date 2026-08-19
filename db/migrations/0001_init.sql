-- Specialty Delivery — initial schema
--
-- Design notes that the rest of the app depends on:
--   * Money is stored as integer cents. Never floats.
--   * Every operator-tunable number lives in `app_settings` or `zones`, never in
--     code, so the operator can change fees/hours/minimums without a deploy.
--   * Orders carry an address *snapshot*. Editing a saved address later must not
--     rewrite where a historical order actually went.
--   * All reads/writes go through the Next.js server (server actions + route
--     handlers) using a privileged connection. RLS is enabled default-deny on
--     every table as defence-in-depth so that a leaked anon key grants nothing.

create extension if not exists pgcrypto;
create extension if not exists citext;

-- ---------------------------------------------------------------------------
-- app_settings — singleton key/value config
-- ---------------------------------------------------------------------------
create table if not exists app_settings (
  key         text primary key,
  value       jsonb not null,
  description text,
  updated_at  timestamptz not null default now(),
  updated_by  text
);

-- ---------------------------------------------------------------------------
-- Menu
-- ---------------------------------------------------------------------------
create table if not exists ingredients (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  description   text,
  -- The crust/base cannot be removed. Non-removable ingredients still render
  -- (so allergens are visible) but their checkbox is disabled.
  is_removable  boolean not null default true,
  is_allergen   boolean not null default false,
  allergen_note text,
  sort_order    int not null default 0,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);
create index if not exists ingredients_active_idx on ingredients (active, sort_order);

create table if not exists drinks (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  size        text,
  price_cents int not null check (price_cents >= 0),
  in_stock    boolean not null default true,
  sort_order  int not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
create index if not exists drinks_active_idx on drinks (active, sort_order);

-- ---------------------------------------------------------------------------
-- Delivery zones
--
-- A zone matches an address by city name, by postal code, or by a GeoJSON
-- polygon — whichever the operator configured. `max_radius_miles` on the
-- settings row is the fallback when geocoding is up but no zone matched.
-- ---------------------------------------------------------------------------
create table if not exists zones (
  id                       uuid primary key default gen_random_uuid(),
  name                     text not null,
  enabled                  boolean not null default true,
  city_names               text[] not null default '{}',
  postal_codes             text[] not null default '{}',
  polygon                  jsonb,          -- GeoJSON Polygon: {type,coordinates}
  delivery_fee_cents       int,            -- null => fall back to global setting
  min_subtotal_cents       int,
  free_delivery_over_cents int,
  eta_minutes              int,
  sort_order               int not null default 0,
  created_at               timestamptz not null default now()
);
create index if not exists zones_enabled_idx on zones (enabled, sort_order);

create table if not exists business_hours (
  weekday    int primary key check (weekday between 0 and 6),  -- 0 = Sunday
  is_closed  boolean not null default false,
  open_time  time not null default '11:00',
  close_time time not null default '21:00'
);

-- ---------------------------------------------------------------------------
-- Customers, addresses, saved cards
-- ---------------------------------------------------------------------------
create table if not exists customers (
  id                 uuid primary key default gen_random_uuid(),
  auth_user_id       uuid unique,          -- null for guest-only records
  email              citext,
  phone              text,                 -- E.164, required on every order
  name               text,
  referral_code      text unique,
  stripe_customer_id text,
  sms_opt_out        boolean not null default false,
  email_opt_out      boolean not null default false,
  -- Set when anti-abuse heuristics fire. Never auto-blocks; queues for review.
  flagged_for_review boolean not null default false,
  flag_reason        text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create unique index if not exists customers_email_idx on customers (email) where email is not null;
create index if not exists customers_phone_idx on customers (phone);

create table if not exists addresses (
  id             uuid primary key default gen_random_uuid(),
  customer_id    uuid not null references customers (id) on delete cascade,
  nickname       text,
  line1          text not null,
  line2          text,
  city           text not null,
  state          text not null default 'OR',
  postal_code    text not null,
  lat            double precision,
  lng            double precision,
  delivery_notes text,
  is_default     boolean not null default false,
  created_at     timestamptz not null default now()
);
create index if not exists addresses_customer_idx on addresses (customer_id);

-- Only the Stripe identifiers and display metadata. Never a PAN, never a CVV.
create table if not exists saved_cards (
  id                        uuid primary key default gen_random_uuid(),
  customer_id               uuid not null references customers (id) on delete cascade,
  stripe_payment_method_id  text not null unique,
  brand                     text,
  last4                     text,
  exp_month                 int,
  exp_year                  int,
  is_default                boolean not null default false,
  created_at                timestamptz not null default now()
);
create index if not exists saved_cards_customer_idx on saved_cards (customer_id);

-- ---------------------------------------------------------------------------
-- Coupons — generic engine. Referral rewards are just one issuer.
-- ---------------------------------------------------------------------------
create table if not exists coupons (
  id                    uuid primary key default gen_random_uuid(),
  code                  text not null unique,
  type                  text not null check (type in ('free_item','percent_off','dollar_off','free_delivery')),
  -- percent_off => basis points (1500 = 15%). dollar_off => cents.
  -- free_item   => number of signature items comped. free_delivery => unused.
  value                 int not null default 0,
  min_subtotal_cents    int not null default 0,
  max_uses_total        int,                -- null = unlimited
  max_uses_per_customer int not null default 1,
  valid_from            timestamptz not null default now(),
  valid_until           timestamptz,
  first_order_only      boolean not null default false,
  auto_apply            boolean not null default false,
  stackable             boolean not null default false,
  -- When set, only this customer may redeem it (referral rewards, service recovery).
  issued_to_customer_id uuid references customers (id) on delete cascade,
  source                text not null default 'manual' check (source in ('manual','referral_reward','referral_signup','promo')),
  active                boolean not null default true,
  times_used            int not null default 0,
  notes                 text,
  created_at            timestamptz not null default now()
);
create index if not exists coupons_issued_idx on coupons (issued_to_customer_id) where issued_to_customer_id is not null;
create index if not exists coupons_autoapply_idx on coupons (auto_apply, active) where auto_apply;

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------
create table if not exists orders (
  id                uuid primary key default gen_random_uuid(),
  order_number      text not null unique,
  customer_id       uuid references customers (id) on delete set null,
  is_guest          boolean not null default true,

  status            text not null default 'pending_payment'
                      check (status in ('pending_payment','received','in_kitchen',
                                        'out_for_delivery','delivered','cancelled')),

  -- Contact details are captured per order; drivers need a number regardless
  -- of whether the buyer has an account.
  contact_name      text,
  contact_phone     text not null,
  contact_email     text,

  -- Address SNAPSHOT. Deliberately denormalised; see header note.
  address_line1     text not null,
  address_line2     text,
  address_city      text not null,
  address_state     text not null default 'OR',
  address_postal    text not null,
  address_lat       double precision,
  address_lng       double precision,
  delivery_notes    text,
  zone_id           uuid references zones (id) on delete set null,
  zone_name         text,

  subtotal_cents      int not null default 0,
  discount_cents      int not null default 0,
  delivery_fee_cents  int not null default 0,
  tax_rate_bps        int not null default 0,
  tax_cents           int not null default 0,
  tip_cents           int not null default 0,
  total_cents         int not null default 0,

  coupon_id         uuid references coupons (id) on delete set null,
  coupon_code       text,

  payment_method    text not null default 'card' check (payment_method in ('card','cash')),
  payment_status    text not null default 'pending'
                      check (payment_status in ('pending','paid','failed','refunded','partially_refunded')),
  stripe_payment_intent_id     text,
  stripe_checkout_session_id   text,
  amount_refunded_cents        int not null default 0,

  -- A double-tapped "Place Order" reuses this key and returns the first order.
  idempotency_key   text not null unique,

  special_instructions text,
  scheduled_for        timestamptz,   -- null = as soon as possible
  slot_key             text,          -- pacing bucket, e.g. 2026-08-19T17:15
  estimated_ready_at   timestamptz,
  eta_window_start     timestamptz,
  eta_window_end       timestamptz,

  delivered_at      timestamptz,
  delivery_photo_url text,
  cancelled_at      timestamptz,
  cancel_reason     text,

  -- Anti-abuse signals. Stored hashed/opaque, used for manual review only.
  device_fingerprint text,
  ip_hash            text,

  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists orders_status_idx     on orders (status, created_at desc);
create index if not exists orders_customer_idx   on orders (customer_id, created_at desc);
create index if not exists orders_slot_idx       on orders (slot_key);
create index if not exists orders_created_idx    on orders (created_at desc);
create index if not exists orders_phone_idx      on orders (contact_phone);

create table if not exists order_items (
  id                   uuid primary key default gen_random_uuid(),
  order_id             uuid not null references orders (id) on delete cascade,
  kind                 text not null check (kind in ('signature','drink')),
  drink_id             uuid references drinks (id) on delete set null,
  name_snapshot        text not null,
  unit_price_cents     int not null,
  quantity             int not null check (quantity > 0),
  line_total_cents     int not null,
  special_instructions text,
  position             int not null default 0
);
create index if not exists order_items_order_idx on order_items (order_id, position);

-- One row per ingredient the customer took OFF a specific line item.
create table if not exists order_item_removals (
  id                     uuid primary key default gen_random_uuid(),
  order_item_id          uuid not null references order_items (id) on delete cascade,
  ingredient_id          uuid references ingredients (id) on delete set null,
  ingredient_name_snapshot text not null
);
create index if not exists removals_item_idx on order_item_removals (order_item_id);

-- Every transition, with who did it. Required for disputes and for reporting.
create table if not exists order_status_events (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references orders (id) on delete cascade,
  from_status text,
  to_status   text not null,
  actor_type  text not null check (actor_type in ('customer','operator','driver','system')),
  actor_id    text,
  note        text,
  created_at  timestamptz not null default now()
);
create index if not exists status_events_order_idx on order_status_events (order_id, created_at);

create table if not exists coupon_redemptions (
  id           uuid primary key default gen_random_uuid(),
  coupon_id    uuid not null references coupons (id) on delete cascade,
  order_id     uuid not null references orders (id) on delete cascade,
  customer_id  uuid references customers (id) on delete set null,
  amount_cents int not null default 0,
  created_at   timestamptz not null default now(),
  unique (coupon_id, order_id)
);
create index if not exists redemptions_customer_idx on coupon_redemptions (customer_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Referrals
--
-- status lifecycle: pending -> qualified -> rewarded
-- The referrer is paid only once the referred customer's first order is
-- DELIVERED and past the refund window. That single rule kills most abuse.
-- ---------------------------------------------------------------------------
create table if not exists referrals (
  id                    uuid primary key default gen_random_uuid(),
  referrer_customer_id  uuid not null references customers (id) on delete cascade,
  referred_customer_id  uuid not null references customers (id) on delete cascade,
  code                  text not null,
  status                text not null default 'pending'
                          check (status in ('pending','qualified','rewarded','rejected')),
  first_order_id        uuid references orders (id) on delete set null,
  reward_coupon_id      uuid references coupons (id) on delete set null,
  qualified_at          timestamptz,
  rewarded_at           timestamptz,
  rejected_reason       text,
  created_at            timestamptz not null default now(),
  unique (referred_customer_id)   -- a customer can only ever be referred once
);
create index if not exists referrals_referrer_idx on referrals (referrer_customer_id, status);
create index if not exists referrals_rewarded_idx on referrals (referrer_customer_id, rewarded_at);

-- Out-of-zone email capture: "tell me when you deliver to my area".
create table if not exists waitlist (
  id          uuid primary key default gen_random_uuid(),
  email       citext not null,
  raw_address text,
  city        text,
  postal_code text,
  lat         double precision,
  lng         double precision,
  created_at  timestamptz not null default now()
);
create index if not exists waitlist_email_idx on waitlist (email);

create table if not exists notifications (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid references orders (id) on delete cascade,
  channel     text not null check (channel in ('sms','email')),
  recipient   text not null,
  template    text not null,
  status      text not null check (status in ('sent','failed','skipped')),
  provider_id text,
  error       text,
  created_at  timestamptz not null default now()
);
create index if not exists notifications_order_idx on notifications (order_id, created_at);

-- Staff. Access is by email match against the authenticated session.
create table if not exists operators (
  id         uuid primary key default gen_random_uuid(),
  email      citext not null unique,
  name       text,
  role       text not null default 'kitchen' check (role in ('admin','kitchen','driver')),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Default-deny RLS. The app server connects with a privileged role that
-- bypasses these; anon/authenticated PostgREST access gets nothing.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'app_settings','ingredients','drinks','zones','business_hours','customers',
    'addresses','saved_cards','coupons','orders','order_items',
    'order_item_removals','order_status_events','coupon_redemptions',
    'referrals','waitlist','notifications','operators'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
  end loop;
end $$;

-- updated_at maintenance
create or replace function touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists orders_touch on orders;
create trigger orders_touch before update on orders
  for each row execute function touch_updated_at();

drop trigger if exists customers_touch on customers;
create trigger customers_touch before update on customers
  for each row execute function touch_updated_at();
