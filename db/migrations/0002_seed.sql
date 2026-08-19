-- Seed data and configurable defaults.
--
-- Everything marked [DECIDE] in the build spec is seeded here as an editable
-- setting with a conservative default, NOT hardcoded in application code.
-- Change them in /admin/settings; no deploy required.

insert into app_settings (key, value, description) values
  ('business_name',            '"Medford Signature"',
     'Display name. Rename once branding is settled.'),
  ('signature_item_name',      '"The Signature"',
     'Name of the one hero item.'),
  ('signature_item_blurb',     '"One thing, done properly. Built fresh, delivered across the Rogue Valley."', 'Short line under the item name.'),
  ('signature_item_price_cents','500',
     'Price per signature item, in cents. Ingredient removals never change this.'),
  ('signature_item_image',     '"/signature.svg"',
     'Hero photo path. Replace with a real photo before launch.'),

  -- [DECIDE] Tax. Oregon has no sales tax, so this is 0 and the tax line is
  -- hidden entirely when zero. Kept in the model for out-of-state expansion.
  ('tax_rate_bps',             '0',
     '[DECIDE] Tax rate in basis points. 0 for Oregon. Tax line is hidden when 0.'),

  -- [DECIDE] Tipping
  ('tips_enabled',             'true',
     '[DECIDE] Show tip presets at checkout.'),
  ('tip_presets_bps',          '[1500, 1800, 2000]',
     'Tip preset percentages in basis points.'),

  -- [DECIDE] Delivery economics. A $5 item cannot absorb a delivery run alone.
  ('delivery_fee_cents',       '399',
     '[DECIDE] Default flat delivery fee. Per-zone override wins when set.'),
  ('min_subtotal_cents',       '1500',
     '[DECIDE] Minimum subtotal before checkout unlocks (1500 = three items).'),
  ('free_delivery_over_cents', '0',
     '[DECIDE] Subtotal at or above which delivery is free. 0 disables.'),

  -- [DECIDE] Kitchen pacing
  ('slot_minutes',             '15',
     'Width of a pacing/scheduling slot in minutes.'),
  ('max_orders_per_slot',      '12',
     '[DECIDE] Max open orders accepted per slot before it shows as full.'),
  ('prep_minutes',             '20',
     'Kitchen prep time used to build the ETA window.'),
  ('default_eta_minutes',      '40',
     'Fallback door-to-door estimate when the zone has none.'),
  ('eta_window_padding_minutes','10',
     'Half-width of the quoted delivery window around the estimate.'),

  -- [DECIDE] Payment methods
  ('cash_on_delivery_enabled', 'false',
     '[DECIDE] Offer cash on delivery. Cash orders are flagged for the driver.'),

  -- Kill switch + scheduling
  ('closed_now',               'false',
     'Operator kill switch. Blocks ASAP orders immediately; scheduling stays open.'),
  ('closed_message',           '"We are closed right now."',
     'Shown to customers when the kill switch is on.'),
  ('scheduling_enabled',       'true',
     'Allow ordering ahead for the next open window.'),
  ('scheduling_horizon_days',  '3',
     'How far ahead a customer may schedule.'),
  ('timezone',                 '"America/Los_Angeles"',
     'Business timezone for hours and slots.'),

  -- Zone fallbacks
  ('origin_lat',               '42.3265',
     'Kitchen latitude (Medford, OR) for radius fallback.'),
  ('origin_lng',               '-122.8756',
     'Kitchen longitude for radius fallback.'),
  ('max_radius_miles',         '18',
     'Radius fallback when geocoding succeeds but no zone polygon/list matched.'),
  ('geocoding_provider',       '"none"',
     'One of: google, mapbox, none. "none" uses the city/ZIP allowlist only.'),

  -- Referral + coupon policy
  ('referral_signup_reward_type',  '"free_item"',
     '[DECIDE] What a NEW customer gets for using a referral code: free_item | dollar_off.'),
  ('referral_signup_reward_value', '1',
     '[DECIDE] free_item => item count; dollar_off => cents.'),
  ('referral_reward_type',         '"free_item"',
     '[DECIDE] What the REFERRER earns once the referral is delivered and past refunds.'),
  ('referral_reward_value',        '1',
     '[DECIDE] free_item => item count; dollar_off => cents.'),
  ('coupon_expiry_days',           '90',
     '[DECIDE] Days an earned referral coupon stays valid. 60-90 is typical.'),
  ('referral_rewards_per_day',     '5',
     'Rate limit: max referral rewards issued to one account per rolling day.'),
  ('refund_window_hours',          '24',
     'Hours after delivery before a referral qualifies (and before it counts as final).'),

  -- Notifications
  ('sms_enabled',   'true',  'Send order updates by SMS when Twilio is configured.'),
  ('email_enabled', 'true',  'Send order updates by email.'),
  ('special_instructions_max', '200', 'Character cap on the free-text field.')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Business hours (local time). Operator-editable.
-- ---------------------------------------------------------------------------
insert into business_hours (weekday, is_closed, open_time, close_time) values
  (0, false, '12:00', '20:00'),
  (1, false, '11:00', '21:00'),
  (2, false, '11:00', '21:00'),
  (3, false, '11:00', '21:00'),
  (4, false, '11:00', '21:00'),
  (5, false, '11:00', '22:00'),
  (6, false, '11:00', '22:00')
on conflict (weekday) do nothing;

-- ---------------------------------------------------------------------------
-- Delivery zones — Medford plus the surrounding Rogue Valley.
-- Toggle a town off from /admin/settings without a deploy.
-- ---------------------------------------------------------------------------
insert into zones (name, city_names, postal_codes, eta_minutes, sort_order) values
  ('Medford',          '{"Medford"}',                          '{"97501","97504"}',        35, 10),
  ('Central Point',    '{"Central Point"}',                    '{"97502"}',                40, 20),
  ('Phoenix',          '{"Phoenix"}',                          '{"97535"}',                40, 30),
  ('Talent',           '{"Talent"}',                           '{"97540"}',                45, 40),
  ('Ashland',          '{"Ashland"}',                          '{"97520"}',                55, 50),
  ('Jacksonville',     '{"Jacksonville"}',                     '{"97530"}',                45, 60),
  ('White City',       '{"White City"}',                       '{"97503"}',                45, 70),
  ('Eagle Point',      '{"Eagle Point"}',                      '{"97524"}',                50, 80),
  ('Gold Hill',        '{"Gold Hill"}',                        '{"97525"}',                50, 90),
  ('Rogue River',      '{"Rogue River"}',                      '{"97537"}',                55, 100),
  ('Shady Cove',       '{"Shady Cove"}',                       '{"97539"}',                60, 110),
  ('Applegate Valley', '{"Applegate","Ruch","Applegate Valley"}','{"97530","97497"}',       60, 120)
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Standard ingredients. Operator-editable; the base is non-removable.
-- ---------------------------------------------------------------------------
insert into ingredients (name, description, is_removable, is_allergen, allergen_note, sort_order) values
  ('Hand-stretched crust', 'The base. Cannot be removed.', false, true,  'Contains wheat/gluten', 10),
  ('Tomato sauce',         null,                            true,  false, null,                    20),
  ('Mozzarella',           null,                            true,  true,  'Contains milk',         30),
  ('Pepperoni',            null,                            true,  false, null,                    40),
  ('Italian sausage',      null,                            true,  false, null,                    50),
  ('Red onion',            null,                            true,  false, null,                    60),
  ('Green pepper',         null,                            true,  false, null,                    70),
  ('Mushroom',             null,                            true,  false, null,                    80),
  ('Black olive',          null,                            true,  false, null,                    90),
  ('Fresh basil',          null,                            true,  false, null,                   100),
  ('Parmesan finish',      null,                            true,  true,  'Contains milk',        110)
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- [DECIDE] Drink lineup and prices. Placeholders — edit in /admin/settings.
-- ---------------------------------------------------------------------------
insert into drinks (name, size, price_cents, sort_order) values
  ('Coke',          '12 oz can',  200, 10),
  ('Diet Coke',     '12 oz can',  200, 20),
  ('Sprite',        '12 oz can',  200, 30),
  ('Root beer',     '12 oz can',  200, 40),
  ('Bottled water', '16.9 oz',    150, 50),
  ('Local cider',   '12 oz can',  400, 60)
on conflict do nothing;
