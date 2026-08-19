import 'server-only';
import { sql } from './db';
import type { SignatureLine } from './types';

export interface HistoryOrder {
  id: string;
  order_number: string;
  status: string;
  total_cents: number;
  created_at: string;
  item_summary: string;
}

export async function getOrderHistory(customerId: string, limit = 20): Promise<HistoryOrder[]> {
  return sql<HistoryOrder[]>`
    select o.id, o.order_number, o.status, o.total_cents, o.created_at,
           coalesce(string_agg(
             case when i.quantity > 1 then i.quantity || ' x ' || i.name_snapshot
                  else i.name_snapshot end,
             ', ' order by i.position), 'No items') as item_summary
      from orders o
      left join order_items i on i.order_id = o.id
     where o.customer_id = ${customerId}
     group by o.id
     order by o.created_at desc
     limit ${limit}
  `;
}

/**
 * Rebuild a past order's signature lines, preserving the exact removals.
 *
 * Removals are matched back to live ingredients by name, because the stored
 * ingredient_id may point at something the operator has since retired. An
 * ingredient that no longer exists is simply dropped from the reorder rather
 * than failing the whole thing.
 */
export async function buildReorder(
  customerId: string | null,
  orderNumber: string,
): Promise<{ signatures: SignatureLine[]; drinks: { drinkId: string; quantity: number }[] } | null> {
  const [order] = await sql<{ id: string; customer_id: string | null }[]>`
    select id, customer_id from orders where order_number = ${orderNumber.toUpperCase()}
  `;
  if (!order) return null;
  // Only the customer who placed it may reorder it.
  if (!customerId || order.customer_id !== customerId) return null;

  const items = await sql<
    {
      kind: string; drink_id: string | null; quantity: number;
      special_instructions: string | null; removal_names: string[];
    }[]
  >`
    select i.kind, i.drink_id, i.quantity, i.special_instructions,
           coalesce(array_agg(r.ingredient_name_snapshot)
                    filter (where r.ingredient_name_snapshot is not null), '{}') as removal_names
      from order_items i
      left join order_item_removals r on r.order_item_id = i.id
     where i.order_id = ${order.id}
     group by i.id
     order by i.position
  `;

  const live = await sql<{ id: string; name: string }[]>`
    select id, name from ingredients where active = true and is_removable = true
  `;
  const byName = new Map(live.map((i) => [i.name.toLowerCase(), i.id]));

  const signatures: SignatureLine[] = [];
  const drinks: { drinkId: string; quantity: number }[] = [];

  for (const item of items) {
    if (item.kind === 'signature') {
      signatures.push({
        key: crypto.randomUUID(),
        removedIngredientIds: item.removal_names
          .map((name) => byName.get(name.toLowerCase()))
          .filter((id): id is string => Boolean(id)),
        specialInstructions: item.special_instructions ?? '',
      });
    } else if (item.drink_id) {
      drinks.push({ drinkId: item.drink_id, quantity: item.quantity });
    }
  }

  return { signatures, drinks };
}

export interface SavedAddress {
  id: string;
  nickname: string | null;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  postal_code: string;
  delivery_notes: string | null;
  is_default: boolean;
}

export async function getSavedAddresses(customerId: string): Promise<SavedAddress[]> {
  return sql<SavedAddress[]>`
    select id, nickname, line1, line2, city, state, postal_code, delivery_notes, is_default
      from addresses where customer_id = ${customerId}
      order by is_default desc, created_at desc
  `;
}

export interface SavedCard {
  id: string;
  brand: string | null;
  last4: string | null;
  exp_month: number | null;
  exp_year: number | null;
}

export async function getSavedCards(customerId: string): Promise<SavedCard[]> {
  return sql<SavedCard[]>`
    select id, brand, last4, exp_month, exp_year
      from saved_cards where customer_id = ${customerId} order by created_at desc
  `;
}
