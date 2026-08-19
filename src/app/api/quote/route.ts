import { NextRequest } from 'next/server';
import { z } from 'zod';
import { resolveQuote } from '@/lib/orders';
import { getCurrentCustomer } from '@/lib/auth';
import { quoteRequestSchema } from '@/lib/validation';
import { fail, fromZodError, ok } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** Live totals for the order page. Called on every cart change, so it stays
 *  read-only and cheap. */
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail('Expected a JSON body.', 'bad_json');
  }

  const parsed = quoteRequestSchema.safeParse(body);
  if (!parsed.success) return fromZodError(parsed.error as z.ZodError);

  try {
    const customer = await getCurrentCustomer();
    const quote = await resolveQuote({
      ...parsed.data,
      address: parsed.data.address?.city || parsed.data.address?.postal_code
        ? {
            city: parsed.data.address.city ?? '',
            postal_code: parsed.data.address.postal_code ?? '',
            lat: parsed.data.address.lat,
            lng: parsed.data.address.lng,
          }
        : null,
      customerId: customer?.id ?? null,
      email: customer?.email ?? null,
      phone: customer?.phone ?? null,
    });
    return ok(quote);
  } catch (err) {
    console.error('[quote] failed:', err);
    return fail('Could not price that order right now.', 'quote_failed', 500);
  }
}
