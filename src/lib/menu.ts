import 'server-only';
import { sql } from './db';
import { ensureMenuSync } from './menu-sync';
import type { Drink, Ingredient, Zone } from './types';
import type { DayHours } from './hours';

export async function getIngredients(): Promise<Ingredient[]> {
  await ensureMenuSync();
  return sql<Ingredient[]>`
    select id, name, description, is_removable, is_allergen, allergen_note, sort_order
      from ingredients where active = true order by sort_order, name
  `;
}

export async function getDrinks(includeOutOfStock = true): Promise<Drink[]> {
  await ensureMenuSync();
  return includeOutOfStock
    ? sql<Drink[]>`
        select id, name, size, price_cents, in_stock, sort_order
          from drinks where active = true order by sort_order, name`
    : sql<Drink[]>`
        select id, name, size, price_cents, in_stock, sort_order
          from drinks where active = true and in_stock = true order by sort_order, name`;
}

export async function getZones(onlyEnabled = false): Promise<Zone[]> {
  return onlyEnabled
    ? sql<Zone[]>`select * from zones where enabled = true order by sort_order, name`
    : sql<Zone[]>`select * from zones order by sort_order, name`;
}

export async function getBusinessHours(): Promise<DayHours[]> {
  const rows = await sql<DayHours[]>`
    select weekday, is_closed, open_time::text as open_time, close_time::text as close_time
      from business_hours order by weekday
  `;
  // A missing row must mean "closed", never "open all day".
  return Array.from({ length: 7 }, (_, weekday) =>
    rows.find((r) => r.weekday === weekday) ?? {
      weekday, is_closed: true, open_time: '00:00', close_time: '00:00',
    });
}
