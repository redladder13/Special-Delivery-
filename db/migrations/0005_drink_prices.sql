-- Drink prices, set by the operator: $1.00 a can, $1.00 for bottled water.
--
-- 0004 seeded the lineup but deliberately left price_cents alone on conflict,
-- so that re-running it could never undo a price set later. That means the
-- prices need their own migration rather than an edit to 0004 — which has
-- already been applied wherever the migrate script has run.
--
-- This is the last of the placeholder pricing. From here prices are changed in
-- /admin/settings, not in SQL.

update drinks set price_cents = 100
 where name in ('Coke','Pepsi','Mountain Dew','Dr Pepper','Sprite','Root beer','Water')
   and active;
