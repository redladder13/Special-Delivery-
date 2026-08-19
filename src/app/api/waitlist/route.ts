import { NextRequest } from 'next/server';
import { z } from 'zod';
import { sql } from '@/lib/db';
import { waitlistSchema } from '@/lib/validation';
import { fail, fromZodError, ok } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** "Tell me when you deliver to my area" — the out-of-zone dead end becomes a
 *  demand signal the operator can use to decide where to expand. */
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail('Expected a JSON body.', 'bad_json');
  }

  const parsed = waitlistSchema.safeParse(body);
  if (!parsed.success) return fromZodError(parsed.error as z.ZodError);

  const d = parsed.data;
  await sql`
    insert into waitlist (email, raw_address, city, postal_code, lat, lng)
    values (${d.email}, ${d.raw_address ?? null}, ${d.city ?? null},
            ${d.postal_code ?? null}, ${d.lat ?? null}, ${d.lng ?? null})
  `;
  return ok({ saved: true });
}
