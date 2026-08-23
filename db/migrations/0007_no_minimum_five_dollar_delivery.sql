-- Operator decision: no order minimum, $5.00 delivery.
--
-- The $15.00 minimum was a placeholder from the original brief ("a minimum
-- subtotal, e.g. 3 items"). It blocked the most natural order there is —
-- one item — so it is gone, and the delivery fee now stands on its own at
-- $5.00 rather than leaning on a large basket to cover the run.
--
-- Both remain editable in /admin/settings; this only moves the defaults so a
-- fresh install matches the live shop.

update app_settings set value = '0'::jsonb,   updated_at = now() where key = 'min_subtotal_cents';
update app_settings set value = '500'::jsonb, updated_at = now() where key = 'delivery_fee_cents';
