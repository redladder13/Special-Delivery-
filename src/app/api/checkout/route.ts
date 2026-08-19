import { NextRequest } from 'next/server';
import { z } from 'zod';
import { placeOrder, CheckoutError } from '@/lib/checkout';
import { getCurrentCustomer } from '@/lib/auth';
import { checkoutRequestSchema } from '@/lib/validation';
import { clientIp, fail, fromZodError, ok, originFrom } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail('Expected a JSON body.', 'bad_json');
  }

  const parsed = checkoutRequestSchema.safeParse(body);
  if (!parsed.success) return fromZodError(parsed.error as z.ZodError);

  try {
    const customer = await getCurrentCustomer();
    const result = await placeOrder(parsed.data, {
      customer,
      origin: originFrom(request),
      ip: clientIp(request),
    });
    return ok(result);
  } catch (err) {
    if (err instanceof CheckoutError) return fail(err.message, err.code, 409);
    console.error('[checkout] failed:', err);
    return fail('Something went wrong placing that order.', 'checkout_failed', 500);
  }
}
