import { cookies } from 'next/headers';
import {
  ADMIN_COOKIE,
  ADMIN_SESSION_DAYS,
  adminPasscodeConfigured,
  clearLoginFailures,
  loginRateLimited,
  mintAdminToken,
  passcodeMatches,
  recordLoginFailure,
} from '@/lib/admin-passcode';
import { clientIp, fail, ok } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** Passcode admin login — see src/lib/admin-passcode.ts for why this exists. */
export async function POST(request: Request) {
  if (!adminPasscodeConfigured()) {
    return fail(
      'Admin passcode is not set up yet. Set ADMIN_PASSWORD in the deployment environment and redeploy.',
      'not_configured',
      503,
    );
  }

  const ip = clientIp(request) ?? 'unknown';
  if (loginRateLimited(ip)) {
    return fail('Too many attempts. Wait 15 minutes and try again.', 'rate_limited', 429);
  }

  const body = (await request.json().catch(() => null)) as { password?: unknown } | null;
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!passcodeMatches(password)) {
    recordLoginFailure(ip);
    // Small delay so online guessing stays slow even across instances.
    await new Promise((resolve) => setTimeout(resolve, 500));
    return fail('That password is not right.', 'bad_password', 401);
  }

  clearLoginFailures(ip);
  const token = mintAdminToken();
  if (!token) return fail('Admin passcode is not set up yet.', 'not_configured', 503);

  const store = await cookies();
  store.set(ADMIN_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: ADMIN_SESSION_DAYS * 24 * 60 * 60,
  });
  return ok({ signedIn: true });
}

export async function DELETE() {
  const store = await cookies();
  store.delete(ADMIN_COOKIE);
  return ok({ signedIn: false });
}
