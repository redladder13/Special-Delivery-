import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Passcode admin access, independent of Supabase Auth.
 *
 * Why this exists: production Supabase env vars were mangled (URL host
 * `*.supabase.com` instead of `*.supabase.co`, anon key truncated), so every
 * sign-in died with "Failed to fetch" and /admin was unreachable. Staff still
 * need in. The operator sets ADMIN_PASSWORD in the deployment environment;
 * knowing it mints a signed, httpOnly session cookie. No password is stored
 * in the repo or the database, and rotating ADMIN_PASSWORD invalidates every
 * outstanding cookie because the signing key derives from it.
 */

export const ADMIN_COOKIE = 'sd_admin';
export const ADMIN_SESSION_DAYS = 7;

export function adminPasscodeConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSWORD);
}

function signingKey(): Buffer | null {
  const secret = process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_PASSWORD;
  if (!secret) return null;
  return createHash('sha256').update(`sd-admin-session:${secret}`).digest();
}

/** Constant-time password check (hash both sides so lengths never leak). */
export function passcodeMatches(candidate: string): boolean {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected || !candidate) return false;
  const a = createHash('sha256').update(candidate).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Signed session token: `v1.<expiry-ms>.<hmac-hex>`. */
export function mintAdminToken(now = Date.now()): string | null {
  const key = signingKey();
  if (!key) return null;
  const exp = now + ADMIN_SESSION_DAYS * 24 * 60 * 60 * 1000;
  const payload = `v1.${exp}`;
  const sig = createHmac('sha256', key).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function verifyAdminToken(token: string | undefined, now = Date.now()): boolean {
  const key = signingKey();
  if (!key || !token) return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp <= now) return false;
  const expected = createHmac('sha256', key).update(`v1.${parts[1]}`).digest('hex');
  const a = Buffer.from(parts[2], 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Best-effort login rate limit. In-memory per instance: serverless spreads
 * attempts across instances, so this slows guessing rather than stopping it
 * outright — the passcode still needs to be a real password.
 */
const attempts = new Map<string, { count: number; windowStart: number }>();
const MAX_ATTEMPTS = 8;
const WINDOW_MS = 15 * 60 * 1000;

export function loginRateLimited(ip: string, now = Date.now()): boolean {
  const entry = attempts.get(ip);
  if (!entry || now - entry.windowStart > WINDOW_MS) return false;
  return entry.count >= MAX_ATTEMPTS;
}

export function recordLoginFailure(ip: string, now = Date.now()): void {
  const entry = attempts.get(ip);
  if (!entry || now - entry.windowStart > WINDOW_MS) {
    attempts.set(ip, { count: 1, windowStart: now });
  } else {
    entry.count += 1;
  }
  if (attempts.size > 10_000) attempts.clear();
}

export function clearLoginFailures(ip: string): void {
  attempts.delete(ip);
}
