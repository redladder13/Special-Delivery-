import 'server-only';
import { sql } from './db';
import type { OrderStatus } from './types';

/** Shape the order board and driver view both render from. */
export interface BoardOrder {
  id: string;
  order_number: string;
  status: OrderStatus;
  payment_status: string;
  payment_method: string;
  contact_name: string | null;
  contact_phone: string;
  address_line1: string;
  address_line2: string | null;
  address_city: string;
  address_postal: string;
  delivery_notes: string | null;
  special_instructions: string | null;
  total_cents: number;
  tip_cents: number;
  zone_name: string | null;
  scheduled_for: string | null;
  estimated_ready_at: string | null;
  eta_window_start: string | null;
  eta_window_end: string | null;
  created_at: string;
  delivered_at: string | null;
  items: {
    kind: string;
    name_snapshot: string;
    quantity: number;
    special_instructions: string | null;
    removals: string[];
  }[];
}

/** Built per call, not once at module scope: a top-level tagged template would
 *  open a connection the moment this module is imported, which `next build`
 *  does while collecting page data. */
function boardSelect() {
  return sql`
  o.id, o.order_number, o.status, o.payment_status, o.payment_method,
  o.contact_name, o.contact_phone, o.address_line1, o.address_line2,
  o.address_city, o.address_postal, o.delivery_notes, o.special_instructions,
  o.total_cents, o.tip_cents, o.zone_name, o.scheduled_for,
  o.estimated_ready_at, o.eta_window_start, o.eta_window_end,
  o.created_at, o.delivered_at,
  coalesce((
    select json_agg(item order by item->>'position')
      from (
        select json_build_object(
          'position', i.position, 'kind', i.kind, 'name_snapshot', i.name_snapshot,
          'quantity', i.quantity, 'special_instructions', i.special_instructions,
          'removals', coalesce((
            select json_agg(r.ingredient_name_snapshot order by r.ingredient_name_snapshot)
              from order_item_removals r where r.order_item_id = i.id), '[]'::json)
        ) as item from order_items i where i.order_id = o.id
      ) items
  ), '[]'::json) as items
  `;
}

/** Everything the kitchen still has to act on. */
export async function getBoardOrders(): Promise<BoardOrder[]> {
  return sql<BoardOrder[]>`
    select ${boardSelect()} from orders o
     where o.status in ('received','in_kitchen','out_for_delivery')
     order by coalesce(o.scheduled_for, o.created_at)
  `;
}

/** Today's run for the driver, plus anything already out. */
export async function getDriverOrders(): Promise<BoardOrder[]> {
  return sql<BoardOrder[]>`
    select ${boardSelect()} from orders o
     where o.status in ('in_kitchen','out_for_delivery')
        or (o.status = 'delivered' and o.delivered_at > now() - interval '12 hours')
     order by
       case o.status when 'out_for_delivery' then 0 when 'in_kitchen' then 1 else 2 end,
       coalesce(o.scheduled_for, o.created_at)
  `;
}

export async function getOrderForTicket(id: string): Promise<BoardOrder | null> {
  const [row] = await sql<BoardOrder[]>`
    select ${boardSelect()} from orders o where o.id = ${id}
  `;
  return row ?? null;
}

export interface DailyReport {
  date: string;
  orders: number;
  gross_cents: number;
  discount_cents: number;
  tips_cents: number;
  delivery_cents: number;
}

export async function getDailyReport(days: number): Promise<DailyReport[]> {
  return sql<DailyReport[]>`
    select to_char(date_trunc('day', created_at), 'YYYY-MM-DD') as date,
           count(*)::int                     as orders,
           coalesce(sum(total_cents), 0)::int    as gross_cents,
           coalesce(sum(discount_cents), 0)::int as discount_cents,
           coalesce(sum(tip_cents), 0)::int      as tips_cents,
           coalesce(sum(delivery_fee_cents), 0)::int as delivery_cents
      from orders
     where payment_status in ('paid','refunded','partially_refunded')
       and status <> 'cancelled'
       and created_at > now() - make_interval(days => ${days})
     group by 1 order by 1 desc
  `;
}

/** Which ingredients get taken off most — a menu decision waiting to happen. */
export async function getTopRemovals(days: number): Promise<{ name: string; count: number }[]> {
  return sql<{ name: string; count: number }[]>`
    select r.ingredient_name_snapshot as name, count(*)::int as count
      from order_item_removals r
      join order_items i on i.id = r.order_item_id
      join orders o on o.id = i.order_id
     where o.created_at > now() - make_interval(days => ${days})
       and o.status <> 'cancelled'
     group by 1 order by count desc, name limit 15
  `;
}

export async function getCouponCost(days: number) {
  const [row] = await sql<{ redemptions: number; cost_cents: number }[]>`
    select count(*)::int as redemptions, coalesce(sum(amount_cents), 0)::int as cost_cents
      from coupon_redemptions
     where created_at > now() - make_interval(days => ${days})
  `;
  return row ?? { redemptions: 0, cost_cents: 0 };
}

export async function getReferralStats() {
  const [row] = await sql<
    { total: number; pending: number; qualified: number; rewarded: number }[]
  >`
    select count(*)::int as total,
           count(*) filter (where status = 'pending')::int   as pending,
           count(*) filter (where status = 'qualified')::int as qualified,
           count(*) filter (where status = 'rewarded')::int  as rewarded
      from referrals
  `;
  return row ?? { total: 0, pending: 0, qualified: 0, rewarded: 0 };
}

export async function getWaitlistDemand(): Promise<{ city: string; count: number }[]> {
  return sql<{ city: string; count: number }[]>`
    select coalesce(nullif(city, ''), postal_code, 'unknown') as city, count(*)::int as count
      from waitlist group by 1 order by count desc limit 10
  `;
}
