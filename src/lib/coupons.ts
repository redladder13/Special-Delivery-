import 'server-only';
import { db, sql, type Db } from './db';
import type { CouponRecord, CouponType } from './types';
import type { PricingCoupon } from './pricing';

/**
 * Generic coupon engine. Referrals are just one issuer of coupons — nothing in
 * here knows about referrals, which is what lets the operator hand out service
 * recovery codes, run a promo, or issue a referral reward through one path.
 */

export interface CouponEvaluation {
  ok: boolean;
  coupon: PricingCoupon | null;
  reason: string | null;
}

export interface CouponContext {
  customerId: string | null;
  /** Used for first-order-only codes and for guest de-duplication. */
  email: string | null;
  phone: string | null;
  now?: Date;
}

export async function findCouponByCode(code: string): Promise<CouponRecord | null> {
  const [row] = await sql<CouponRecord[]>`
    select * from coupons where upper(code) = upper(${code.trim()})
  `;
  return row ?? null;
}

/**
 * Decide whether a coupon may be used. Every rejection returns a message the
 * customer can act on; nothing here silently drops a code.
 */
export async function evaluateCoupon(
  code: string,
  ctx: CouponContext,
): Promise<CouponEvaluation> {
  const reject = (reason: string): CouponEvaluation => ({ ok: false, coupon: null, reason });
  const now = ctx.now ?? new Date();

  const coupon = await findCouponByCode(code);
  if (!coupon) return reject('That code is not recognised.');
  if (!coupon.active) return reject('That code is no longer active.');
  if (new Date(coupon.valid_from) > now) return reject('That code is not active yet.');
  if (coupon.valid_until && new Date(coupon.valid_until) < now) {
    return reject('That code has expired.');
  }
  if (coupon.max_uses_total != null && coupon.times_used >= coupon.max_uses_total) {
    return reject('That code has been fully redeemed.');
  }
  if (coupon.issued_to_customer_id && coupon.issued_to_customer_id !== ctx.customerId) {
    // Do not confirm that the code exists for someone else.
    return reject('That code is not available on this account.');
  }

  if (ctx.customerId) {
    const [{ count }] = await sql<{ count: string }[]>`
      select count(*)::text as count from coupon_redemptions
       where coupon_id = ${coupon.id} and customer_id = ${ctx.customerId}
    `;
    if (Number(count) >= coupon.max_uses_per_customer) {
      return reject('You have already used that code.');
    }
  }

  if (coupon.first_order_only) {
    const prior = await countPriorOrders(ctx);
    if (prior > 0) return reject('That code is for first orders only.');
  }

  return {
    ok: true,
    reason: null,
    coupon: {
      id: coupon.id,
      code: coupon.code,
      type: coupon.type,
      value: coupon.value,
      min_subtotal_cents: coupon.min_subtotal_cents,
    },
  };
}

/**
 * First-order checks (and referral anti-abuse) deliberately match on phone and
 * email as well as account. Free-mail addresses are trivially recycled; a phone
 * number is not.
 *
 * "Prior order" means anything the kitchen has accepted — not just anything
 * paid. Requiring payment would leave a window where someone places several
 * orders in a row before the first webhook lands and claims a first-order
 * offer on each. Abandoned pending_payment orders and cancellations do not
 * count, since neither is a real order.
 */
export async function countPriorOrders(ctx: CouponContext): Promise<number> {
  const [row] = await sql<{ count: string }[]>`
    select count(*)::text as count from orders
     where status not in ('cancelled','pending_payment')
       and (
            (${ctx.customerId}::uuid is not null and customer_id = ${ctx.customerId}::uuid)
         or (${ctx.phone}::text  is not null and contact_phone = ${ctx.phone}::text)
         or (${ctx.email}::text  is not null and lower(contact_email) = lower(${ctx.email}::text))
       )
  `;
  return Number(row?.count ?? 0);
}

/** Public codes the operator wants applied without the customer typing them. */
export async function findAutoApplyCoupon(ctx: CouponContext): Promise<CouponEvaluation | null> {
  const rows = await sql<CouponRecord[]>`
    select * from coupons
     where auto_apply = true and active = true
       and valid_from <= now()
       and (valid_until is null or valid_until >= now())
       and issued_to_customer_id is null
     order by created_at desc
  `;
  for (const row of rows) {
    const evaluated = await evaluateCoupon(row.code, ctx);
    if (evaluated.ok) return evaluated;
  }
  return null;
}

/** Records a redemption and bumps the counter. Call inside the order transaction. */
export async function recordRedemption(
  tx: Db,
  args: { couponId: string; orderId: string; customerId: string | null; amountCents: number },
): Promise<void> {
  await tx`
    insert into coupon_redemptions (coupon_id, order_id, customer_id, amount_cents)
    values (${args.couponId}, ${args.orderId}, ${args.customerId}, ${args.amountCents})
    on conflict (coupon_id, order_id) do nothing
  `;
  await tx`update coupons set times_used = times_used + 1 where id = ${args.couponId}`;
}

/** Undo a redemption when an order is cancelled before it is made. */
export async function releaseRedemption(orderId: string): Promise<void> {
  await sql.begin(async (tx) => {
    const rows = await tx<{ coupon_id: string }[]>`
      delete from coupon_redemptions where order_id = ${orderId} returning coupon_id
    `;
    for (const row of rows) {
      await tx`
        update coupons set times_used = greatest(0, times_used - 1) where id = ${row.coupon_id}
      `;
    }
  });
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export async function generateCouponCode(prefix: string): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const body = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
    const code = `${prefix}${body}`;
    const [clash] = await sql`select 1 from coupons where code = ${code}`;
    if (!clash) return code;
  }
  throw new Error('Could not allocate a unique coupon code.');
}

export interface IssueCouponArgs {
  type: CouponType;
  value: number;
  customerId?: string | null;
  source?: 'manual' | 'referral_reward' | 'referral_signup' | 'promo';
  expiresInDays?: number | null;
  minSubtotalCents?: number;
  firstOrderOnly?: boolean;
  maxUsesTotal?: number | null;
  maxUsesPerCustomer?: number;
  codePrefix?: string;
  notes?: string;
}

export async function issueCoupon(
  args: IssueCouponArgs,
  tx: Db = db,
): Promise<CouponRecord> {
  const code = await generateCouponCode(args.codePrefix ?? 'RV');
  const validUntil =
    args.expiresInDays && args.expiresInDays > 0
      ? new Date(Date.now() + args.expiresInDays * 86_400_000)
      : null;

  const [row] = await tx<CouponRecord[]>`
    insert into coupons (
      code, type, value, min_subtotal_cents, max_uses_total, max_uses_per_customer,
      valid_until, first_order_only, issued_to_customer_id, source, notes
    ) values (
      ${code}, ${args.type}, ${args.value}, ${args.minSubtotalCents ?? 0},
      ${args.maxUsesTotal ?? (args.customerId ? 1 : null)},
      ${args.maxUsesPerCustomer ?? 1},
      ${validUntil}, ${args.firstOrderOnly ?? false},
      ${args.customerId ?? null}, ${args.source ?? 'manual'}, ${args.notes ?? null}
    ) returning *
  `;
  return row;
}
