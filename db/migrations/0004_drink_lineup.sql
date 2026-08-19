-- The real drink lineup.
--
-- Replaces the placeholder list from 0002. Same reasoning as 0003: a new
-- migration rather than an edit, because 0002 has already been applied.
--
-- PRICES AND SIZES ARE STILL PLACEHOLDERS. The lineup is what the operator
-- specified; what to charge for each is an open [DECIDE] item. Every price
-- here is editable in /admin/settings without a deploy — see DECISIONS.md.

-- One live row per drink name, so the upsert below has something to match on
-- and so the migration is safe to replay. Retired drinks are excluded, letting
-- a name come back onto the menu later.
create unique index if not exists drinks_active_name_idx
  on drinks (name) where active;

-- Upsert rather than delete-and-recreate: Coke, Sprite and Root beer already
-- exist from 0002, and order_items.drink_id points at those rows. Keeping the
-- ids keeps reorder working for anyone who has already bought one.
insert into drinks (name, size, price_cents, in_stock, sort_order, active)
values
  ('Coke',         '12 oz can',       200, true, 10, true),
  ('Pepsi',        '12 oz can',       200, true, 20, true),
  ('Mountain Dew', '12 oz can',       200, true, 30, true),
  ('Dr Pepper',    '12 oz can',       200, true, 40, true),
  ('Sprite',       '12 oz can',       200, true, 50, true),
  ('Root beer',    '12 oz can',       200, true, 60, true),
  ('Water',        '16.9 oz bottle',  150, true, 70, true)
on conflict (name) where active
  do update set size = excluded.size, sort_order = excluded.sort_order;
-- Deliberately does NOT overwrite price_cents or in_stock. Re-running this must
-- not undo a price the operator has since set, or put a sold-out drink back on
-- the menu mid-service.

-- Retire anything left over from the placeholder lineup. Referenced rows are
-- deactivated rather than deleted so past orders keep pointing at a real row.
do $$
declare
  keep text[] := array['Coke','Pepsi','Mountain Dew','Dr Pepper','Sprite','Root beer','Water'];
begin
  update drinks set active = false
   where active and name <> all(keep)
     and exists (select 1 from order_items i where i.drink_id = drinks.id);

  delete from drinks
   where name <> all(keep)
     and not exists (select 1 from order_items i where i.drink_id = drinks.id);
end $$;
