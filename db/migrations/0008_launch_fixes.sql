-- Drink prices per settled menu: sodas $2.00, water $1.50 (0005 set $1 flat).
update drinks set price_cents = 200
 where name in ('Coke','Pepsi','Mountain Dew','Dr Pepper','Sprite','Root beer') and active;
update drinks set price_cents = 150 where name = 'Water' and active;

-- Unguessable per-order tracking token: order numbers are short/human, so the
-- tracker and customer-cancel require this token (or account ownership).
alter table orders add column if not exists tracking_token text;
update orders set tracking_token = md5(random()::text || clock_timestamp()::text || id::text)
 where tracking_token is null;
alter table orders alter column tracking_token set not null;
create unique index if not exists orders_tracking_token_key on orders (tracking_token);

create index if not exists orders_stripe_payment_intent_idx on orders (stripe_payment_intent_id);
create index if not exists orders_stripe_checkout_session_idx on orders (stripe_checkout_session_id);
create unique index if not exists coupons_code_upper_key on coupons (upper(code));
