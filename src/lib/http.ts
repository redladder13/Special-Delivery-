import { NextResponse } from 'next/server';
import { ZodError } from 'zod';

/** One response shape for every API route, so the client has one error path. */
export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json({ ok: true, data }, init);
}

export function fail(message: string, code = 'error', status = 400) {
  return NextResponse.json({ ok: false, error: { message, code } }, { status });
}

export function fromZodError(error: ZodError) {
  const first = error.issues[0];
  return fail(first?.message ?? 'That request was not valid.', 'validation', 422);
}

/** Public origin for links we hand to Stripe, SMS and email. */
export function originFrom(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  // A copied .env.example must not send production customers to localhost.
  if (configured && !(process.env.NODE_ENV === 'production' && /localhost|127\.0\.0\.1/.test(configured))) {
    return configured.replace(/\/$/, '');
  }
  const url = new URL(request.url);
  return `${url.protocol}//${url.host}`;
}

export function clientIp(request: Request): string | null {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return request.headers.get('x-real-ip');
}
