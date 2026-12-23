import { NextRequest } from 'next/server';
import { getTrackedOrder } from '@/app/order/[number]/page';
import { fail, ok } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** Polled by the tracker every 10 seconds. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ number: string }> },
) {
  const { number } = await params;
  const { getCurrentCustomer } = await import('@/lib/auth');
  const customer = await getCurrentCustomer().catch(() => null);
  const order = await getTrackedOrder(
    number, request.nextUrl.searchParams.get('t'), customer?.id ?? null,
  );
  if (!order) return fail('Order not found.', 'not_found', 404);
  return ok(order);
}
