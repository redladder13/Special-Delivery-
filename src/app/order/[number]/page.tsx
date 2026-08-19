import { notFound } from 'next/navigation';
import { sql } from '@/lib/db';
import { getSettings } from '@/lib/settings';
import { getCurrentCustomer } from '@/lib/auth';
import OrderTracker from '@/components/OrderTracker';
import type { OrderStatus } from '@/lib/types';

export const dynamic = 'force-dynamic';

export interface TrackedOrder {
  id: string;
  order_number: string;
  status: OrderStatus;
  payment_status: string;
  payment_method: string;
  contact_name: string | null;
  contact_email: string | null;
  address_line1: string;
  address_line2: string | null;
  address_city: string;
  address_postal: string;
  delivery_notes: string | null;
  subtotal_cents: number;
  discount_cents: number;
  delivery_fee_cents: number;
  tax_cents: number;
  tip_cents: number;
  total_cents: number;
  coupon_code: string | null;
  special_instructions: string | null;
  eta_window_start: string | null;
  eta_window_end: string | null;
  scheduled_for: string | null;
  created_at: string;
  items: {
    kind: string;
    name_snapshot: string;
    quantity: number;
    line_total_cents: number;
    special_instructions: string | null;
    removals: string[];
  }[];
}

export async function getTrackedOrder(orderNumber: string): Promise<TrackedOrder | null> {
  const [order] = await sql<TrackedOrder[]>`
    select o.*, coalesce(
      (
        select json_agg(item order by item->>'position')
          from (
            select json_build_object(
              'position', i.position,
              'kind', i.kind,
              'name_snapshot', i.name_snapshot,
              'quantity', i.quantity,
              'line_total_cents', i.line_total_cents,
              'special_instructions', i.special_instructions,
              'removals', coalesce(
                (select json_agg(r.ingredient_name_snapshot order by r.ingredient_name_snapshot)
                   from order_item_removals r where r.order_item_id = i.id),
                '[]'::json)
            ) as item
              from order_items i where i.order_id = o.id
          ) items
      ), '[]'::json) as items
      from orders o
     where o.order_number = ${orderNumber.toUpperCase()}
  `;
  return order ?? null;
}

export default async function OrderPage({
  params,
}: {
  params: Promise<{ number: string }>;
}) {
  const { number } = await params;
  const [order, settings, customer] = await Promise.all([
    getTrackedOrder(number),
    getSettings(),
    getCurrentCustomer().catch(() => null),
  ]);
  if (!order) notFound();

  return (
    <OrderTracker
      order={order}
      businessName={settings.business_name}
      timezone={settings.timezone}
      refundWindowHours={settings.refund_window_hours}
      offerAccount={!customer && Boolean(order.contact_email)}
    />
  );
}
