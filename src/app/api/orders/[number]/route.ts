import { NextRequest } from 'next/server';
import { getTrackedOrder } from '@/app/order/[number]/page';
import { fail, ok } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** Polled by the tracker every 10 seconds. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ number: string }> },
) {
  const { number } = await params;
  const order = await getTrackedOrder(number);
  if (!order) return fail('Order not found.', 'not_found', 404);
  return ok(order);
}
