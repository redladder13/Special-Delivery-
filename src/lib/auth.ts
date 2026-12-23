import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { sql } from './db';
import { ADMIN_COOKIE, verifyAdminToken } from './admin-passcode';
import { supabaseAnonKey, supabaseUrl } from './supabase-env';

/**
 * Sessions come from Supabase Auth (email + password and magic link). The
 * customer record is ours; `customers.auth_user_id` links the two, and a guest
 * order can be claimed later by matching on email.
 */

export async function supabaseServer() {
  const store = await cookies();
  const url = supabaseUrl();
  const key = supabaseAnonKey();
  if (!url || !key) return null;

  return createServerClient(url, key, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list: { name: string; value: string; options?: Record<string, unknown> }[]) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options as never);
        } catch {
          // Called from a Server Component, where cookies are read-only. The
          // middleware refreshes the session, so this is safe to ignore.
        }
      },
    },
  });
}

export interface SessionUser {
  authUserId: string;
  email: string;
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const supabase = await supabaseServer();
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user?.email) return null;
    return { authUserId: data.user.id, email: data.user.email };
  } catch {
    // Auth backend unreachable (bad URL/key, project paused). Treat as signed
    // out instead of crashing every page that asks who this is.
    return null;
  }
}

export interface CurrentCustomer {
  id: string;
  email: string | null;
  phone: string | null;
  name: string | null;
  referral_code: string | null;
  stripe_customer_id: string | null;
  sms_opt_out: boolean;
  email_opt_out: boolean;
}

/** The signed-in customer, creating their record on first sight. */
export async function getCurrentCustomer(): Promise<CurrentCustomer | null> {
  const user = await getSessionUser();
  if (!user) return null;

  const [existing] = await sql<CurrentCustomer[]>`
    select id, email, phone, name, referral_code, stripe_customer_id, sms_opt_out, email_opt_out
    from customers where auth_user_id = ${user.authUserId}
  `;
  if (existing) return existing;

  // A guest who later signs up with the same email keeps their order history.
  const [claimed] = await sql<CurrentCustomer[]>`
    update customers
       set auth_user_id = ${user.authUserId}, updated_at = now()
     where auth_user_id is null and email = ${user.email}
    returning id, email, phone, name, referral_code, stripe_customer_id, sms_opt_out, email_opt_out
  `;
  if (claimed) return claimed;

  const [created] = await sql<CurrentCustomer[]>`
    insert into customers (auth_user_id, email, referral_code)
    values (${user.authUserId}, ${user.email}, ${await generateReferralCode()})
    returning id, email, phone, name, referral_code, stripe_customer_id, sms_opt_out, email_opt_out
  `;
  return created;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I/O/0/1

export async function generateReferralCode(): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    let code = '';
    const bytes = crypto.getRandomValues(new Uint8Array(7));
    for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
    const [clash] = await sql`select 1 from customers where referral_code = ${code}`;
    if (!clash) return code;
  }
  throw new Error('Could not allocate a unique referral code.');
}

export type OperatorRole = 'admin' | 'kitchen' | 'driver';

export interface Operator {
  id: string;
  email: string;
  name: string | null;
  role: OperatorRole;
}

/**
 * Staff access. An email in ADMIN_BOOTSTRAP_EMAILS is treated as an admin even
 * with no `operators` row, so the first admin can get in on a fresh install.
 */
export async function getOperator(): Promise<Operator | null> {
  // Passcode session first: it works even when Supabase Auth is down.
  const store = await cookies();
  if (verifyAdminToken(store.get(ADMIN_COOKIE)?.value)) {
    const email =
      (process.env.ADMIN_BOOTSTRAP_EMAILS ?? '').split(',')[0]?.trim() || 'admin';
    return { id: 'passcode', email, name: 'Admin', role: 'admin' };
  }

  const user = await getSessionUser();
  if (!user) return null;

  const [row] = await sql<Operator[]>`
    select id, email, name, role from operators
     where email = ${user.email} and active = true
  `;
  if (row) return row;

  const bootstrap = (process.env.ADMIN_BOOTSTRAP_EMAILS ?? '')
    .split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (bootstrap.includes(user.email.toLowerCase())) {
    return { id: 'bootstrap', email: user.email, name: 'Bootstrap admin', role: 'admin' };
  }
  return null;
}

export async function requireOperator(roles?: OperatorRole[]): Promise<Operator> {
  const op = await getOperator();
  if (!op) throw new AuthError('Staff sign-in required.');
  if (roles && !roles.includes(op.role) && op.role !== 'admin') {
    throw new AuthError('Your account does not have access to this area.');
  }
  return op;
}

export class AuthError extends Error {}
