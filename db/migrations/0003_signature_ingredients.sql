-- The real signature item: a BBQ chicken tortilla.
--
-- 0002 seeded a placeholder pizza ingredient list. This replaces it with the
-- actual build. Written as its own migration rather than an edit to 0002,
-- because 0002 has already been applied wherever the migrate script has run and
-- an applied migration never changes.

-- ---------------------------------------------------------------------------
-- Retire the placeholders.
--
-- Anything a real order already references is deactivated rather than deleted:
-- order_item_removals points at these rows, and a past ticket must still read
-- the way it read on the day it was made. Everything else goes.
-- ---------------------------------------------------------------------------
do $$
declare
  placeholders text[] := array[
    'Hand-stretched crust','Tomato sauce','Mozzarella','Pepperoni',
    'Italian sausage','Red onion','Green pepper','Mushroom','Black olive',
    'Fresh basil','Parmesan finish'
  ];
begin
  update ingredients set active = false
   where name = any(placeholders)
     and exists (select 1 from order_item_removals r where r.ingredient_id = ingredients.id);

  delete from ingredients
   where name = any(placeholders)
     and not exists (select 1 from order_item_removals r where r.ingredient_id = ingredients.id);
end $$;

-- One live row per ingredient name. Created before the insert below so the
-- on-conflict clause has something to infer from, which is what makes this
-- migration safe to replay by hand. Retired rows are excluded from the index,
-- so a name can be reused after being taken off the menu.
create unique index if not exists ingredients_active_name_idx
  on ingredients (name) where active;

-- ---------------------------------------------------------------------------
-- The build, in the order it is assembled.
--
-- The tortilla is the base, so it is not removable — it still renders, with its
-- allergen note, but its checkbox is disabled.
-- ---------------------------------------------------------------------------
insert into ingredients (name, description, is_removable, is_allergen, allergen_note, sort_order, active)
values
  ('8" flour tortilla',     'The base. Cannot be removed.', false, true,  'Contains wheat/gluten', 10, true),
  ('BBQ sauce',             null,                           true,  false, null,                    20, true),
  ('Mozzarella cheese',     null,                           true,  true,  'Contains milk',         30, true),
  ('Medium cheddar cheese', null,                           true,  true,  'Contains milk',         40, true),
  ('Shredded chicken',      null,                           true,  false, null,                    50, true),
  ('Pineapple',             null,                           true,  false, null,                    60, true)
on conflict do nothing;
