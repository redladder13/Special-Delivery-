import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { settleDueReferrals } from '@/lib/referrals';

export const dynamic = 'force-dynamic';

/**
 * Referral rewards become due when the refund window elapses, which usually
 * happens with no request in flight. A scheduled sweep is what actually pays
 * them out; settleDueReferrals is idempotent so running it often is safe.
 *
 * Wired up in vercel.json to run daily; see the README for why daily rather than
 * hourly. Any scheduler works — it just needs the CRON_SECRET header.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ ok: false, error: 'CRON_SECRET is not set.' }, { status: 500 });
  }

  const provided =
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const a = Buffer.from(provided);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const result = await settleDueReferrals();
  return NextResponse.json({ ok: true, ...result });
}
