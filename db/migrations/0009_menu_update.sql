-- Menu update (operator, 2026-12-22): add red onion and bacon to the
-- signature build; take Pepsi and Root beer off the drink lineup.
--
-- New migration rather than edits to 0003/0004, because those have already
-- been applied wherever the migrate script has run and an applied migration
-- never changes.

-- ---------------------------------------------------------------------------
-- Ingredients. Both removable, neither is a standard allergen.
-- Sort order follows assembly: bacon with the chicken (50), before the
-- pineapple (60); red onion last as the fresh topping.
-- 'Red onion' existed in the 0002 placeholder list and was retired by 0003;
-- if that row survives inactive (referenced by a past order), this inserts a
-- fresh active row alongside it — the partial unique index only covers
-- active names, and on-conflict makes replaying this file a no-op.
-- ---------------------------------------------------------------------------
insert into ingredients (name, description, is_removable, is_allergen, allergen_note, sort_order, active)
values
  ('Bacon',     null, true, false, null, 55, true),
  ('Red onion', null, true, false, null, 70, true)
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Drinks. Deactivate rather than delete: order_items.drink_id points at
-- these rows, and a past ticket must still read the way it read on the day
-- it was made. Inactive drinks disappear from the menu (getDrinks filters
-- on active) and cannot be ordered or reordered.
-- ---------------------------------------------------------------------------
update drinks set active = false
 where name in ('Pepsi', 'Root beer') and active;
