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

export async function getTrackedOrder(
  orderNumber: string,
  token?: string | null,
  customerId?: string | null,
): Promise<TrackedOrder | null> {
  const [order] = await sql<(TrackedOrder & { tracking_token: string; customer_id: string | null })[]>`
    select o.id, o.order_number, o.status, o.payment_status, o.payment_method,
           o.contact_name, o.contact_email, o.address_line1, o.address_line2,
           o.address_city, o.address_postal, o.delivery_notes, o.subtotal_cents,
           o.discount_cents, o.delivery_fee_cents, o.tax_cents, o.tip_cents,
           o.total_cents, o.coupon_code, o.special_instructions,
           o.eta_window_start, o.eta_window_end, o.scheduled_for, o.created_at,
           o.tracking_token, o.customer_id, coalesce(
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
  if (!order) return null;
  // Order numbers are short and guessable; the token (or account ownership)
  // is the credential. Never serialize token/customer_id to the client.
  const { tracking_token, customer_id, ...safe } = order;
  if (token && token === tracking_token) return safe;
  if (customerId && customer_id && customerId === customer_id) return safe;
  return null;
}

export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ number: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const { number } = await params;
  const { t } = await searchParams;
  const customer = await getCurrentCustomer().catch(() => null);
  const [order, settings] = await Promise.all([
    getTrackedOrder(number, t ?? null, customer?.id ?? null),
    getSettings(),
  ]);
  if (!order) notFound();

  return (
    <OrderTracker
      order={order}
      businessName={settings.business_name}
      timezone={settings.timezone}
      refundWindowHours={settings.refund_window_hours}
      offerAccount={!customer && Boolean(order.contact_email)}
      trackingToken={t ?? null}
    />
  );
}
