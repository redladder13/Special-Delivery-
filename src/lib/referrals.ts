import 'server-only';
import { db, sql, type Db } from './db';
import { countPriorOrders, issueCoupon } from './coupons';
import type { PricingCoupon } from './pricing';
import { getSettings } from './settings';
import type { CouponType } from './types';

/**
 * Referral program, layered on the coupon engine.
 *
 * The one rule that prevents most abuse: the referrer is paid when the referred
 * customer's first order has been DELIVERED and has cleared the refund window.
 * Not at signup, not at checkout. Everything else here is a second line of
 * defence around that.
 */

export interface ReferralDashboard {
  code: string | null;
  link: string | null;
  pending: number;
  qualified: number;
  rewarded: number;
  couponsEarned: {
    code: string;
    type: string;
    value: number;
    valid_until: string | null;
    times_used: number;
    max_uses_total: number | null;
  }[];
}

export async function getReferralDashboard(
  customerId: string,
  origin: string,
): Promise<ReferralDashboard> {
  const [customer] = await sql<{ referral_code: string | null }[]>`
    select referral_code from customers where id = ${customerId}
  `;

  const counts = await sql<{ status: string; count: string }[]>`
    select status, count(*)::text as count from referrals
     where referrer_customer_id = ${customerId} group by status
  `;
  const byStatus = (s: string) => Number(counts.find((c) => c.status === s)?.count ?? 0);

  const coupons = await sql<ReferralDashboard['couponsEarned']>`
    select code, type, value, valid_until, times_used, max_uses_total
      from coupons
     where issued_to_customer_id = ${customerId} and source = 'referral_reward'
     order by created_at desc
  `;

  const code = customer?.referral_code ?? null;
  return {
    code,
    link: code ? `${origin}/r/${code}` : null,
    // "Pending" is what the customer cares about: sent but not yet paid out.
    pending: byStatus('pending') + byStatus('qualified'),
    qualified: byStatus('qualified'),
    rewarded: byStatus('rewarded'),
    couponsEarned: coupons,
  };
}

export interface AttachReferralArgs {
  code: string;
  referredCustomerId: string;
  referredEmail: string | null;
  referredPhone: string | null;
  addressLine1: string | null;
  addressPostal: string | null;
  /** The order being placed. It already exists in this transaction, so it is
   *  excluded from the "has this customer ordered before?" check. */
  currentOrderId: string;
  deviceFingerprint?: string | null;
  ipHash?: string | null;
}

export interface AttachReferralResult {
  ok: boolean;
  reason?: string;
  referrerCustomerId?: string;
}

/**
 * Link a new customer to whoever referred them. Runs at first order, not at
 * signup, so we can de-duplicate on phone and delivery address as well as email.
 */
export async function attachReferral(
  args: AttachReferralArgs,
  tx: Db = db,
): Promise<AttachReferralResult> {
  const [referrer] = await tx<{ id: string }[]>`
    select id from customers where upper(referral_code) = upper(${args.code.trim()})
  `;
  if (!referrer) return { ok: false, reason: 'unknown_code' };

  // 1. You cannot refer yourself.
  if (referrer.id === args.referredCustomerId) {
    return { ok: false, reason: 'self_referral' };
  }

  // 2. A customer can only ever be referred once.
  const [already] = await tx`
    select 1 from referrals where referred_customer_id = ${args.referredCustomerId}
  `;
  if (already) return { ok: false, reason: 'already_referred' };

  // 3. A referral rewards a NEW customer. An existing one typing a friend's
  //    code on their fifth order is not a referral, however they reached us.
  const [returning] = await tx`
    select 1 from orders
     where customer_id = ${args.referredCustomerId}
       and id <> ${args.currentOrderId}
       and status <> 'cancelled'
     limit 1
  `;
  if (returning) return { ok: false, reason: 'not_a_new_customer' };

  // 4. De-duplicate on phone and delivery address, not just email. Recycled
  //    free-mail addresses are the cheapest way to farm a referral program.
  const [dupe] = await tx<{ id: string }[]>`
    select o.id from orders o
     where o.status <> 'cancelled'
       and o.id <> ${args.currentOrderId}
       and o.customer_id is distinct from ${args.referredCustomerId}::uuid
       and (
            (${args.referredPhone}::text is not null and o.contact_phone = ${args.referredPhone}::text)
         or (${args.addressLine1}::text is not null and ${args.addressPostal}::text is not null
             and lower(o.address_line1) = lower(${args.addressLine1}::text)
             and o.address_postal = ${args.addressPostal}::text)
       )
     limit 1
  `;
  if (dupe) return { ok: false, reason: 'duplicate_household' };

  await tx`
    insert into referrals (referrer_customer_id, referred_customer_id, code, status)
    values (${referrer.id}, ${args.referredCustomerId}, ${args.code.trim().toUpperCase()}, 'pending')
    on conflict (referred_customer_id) do nothing
  `;

  // 5. Shared device or IP is a review signal, never an auto-block — families
  //    and roommates share both, and blocking them is worse than a manual look.
  if (args.deviceFingerprint || args.ipHash) {
    const [shared] = await tx<{ id: string }[]>`
      select o.id from orders o
       where o.customer_id = ${referrer.id}
         and (
              (${args.deviceFingerprint ?? null}::text is not null and o.device_fingerprint = ${args.deviceFingerprint ?? null}::text)
           or (${args.ipHash ?? null}::text is not null and o.ip_hash = ${args.ipHash ?? null}::text)
         )
       limit 1
    `;
    if (shared) {
      await flagForReview(tx, referrer.id, 'Referral shares a device fingerprint or IP with the referrer.');
      await flagForReview(tx, args.referredCustomerId, 'Shares a device fingerprint or IP with their referrer.');
    }
  }

  return { ok: true, referrerCustomerId: referrer.id };
}

async function flagForReview(tx: Db, customerId: string, reason: string) {
  await tx`
    update customers
       set flagged_for_review = true,
           flag_reason = coalesce(flag_reason || ' | ', '') || ${reason}
     where id = ${customerId} and flagged_for_review = false
  `;
}

/** Attach the referral to the order that triggered it. */
export async function markReferralFirstOrder(
  referredCustomerId: string,
  orderId: string,
  tx: Db = db,
): Promise<void> {
  await tx`
    update referrals set first_order_id = ${orderId}
     where referred_customer_id = ${referredCustomerId} and first_order_id is null
  `;
}

/**
 * Pay out every referral whose first order is delivered and past the refund
 * window. Idempotent and safe to run repeatedly — call it after a delivery and
 * from a cron sweep, since the refund window usually expires with no traffic.
 */
export async function settleDueReferrals(): Promise<{ rewarded: number; skipped: string[] }> {
  const settings = await getSettings();
  const skipped: string[] = [];
  let rewarded = 0;

  const due = await sql<{ id: string; referrer_customer_id: string }[]>`
    select r.id, r.referrer_customer_id
      from referrals r
      join orders o on o.id = r.first_order_id
     where r.status in ('pending','qualified')
       and o.status = 'delivered'
       and o.payment_status = 'paid'
       and o.delivered_at is not null
       and o.delivered_at < now() - make_interval(hours => ${settings.refund_window_hours})
  `;

  for (const referral of due) {
    // Rate limit: cap how many rewards one account can earn per rolling day.
    const [{ count }] = await sql<{ count: string }[]>`
      select count(*)::text as count from referrals
       where referrer_customer_id = ${referral.referrer_customer_id}
         and status = 'rewarded'
         and rewarded_at > now() - interval '1 day'
    `;
    if (Number(count) >= settings.referral_rewards_per_day) {
      // Left qualified, so the next sweep picks it up rather than losing it.
      await sql`
        update referrals set status = 'qualified', qualified_at = coalesce(qualified_at, now())
         where id = ${referral.id}
      `;
      skipped.push(referral.id);
      continue;
    }

    await sql.begin(async (tx) => {
      // Re-check inside the transaction so two concurrent sweeps cannot both pay.
      const [locked] = await tx<{ status: string }[]>`
        select status from referrals where id = ${referral.id} for update
      `;
      if (!locked || locked.status === 'rewarded') return;

      const coupon = await issueCoupon(
        {
          type: settings.referral_reward_type as CouponType,
          value: settings.referral_reward_value,
          customerId: referral.referrer_customer_id,
          source: 'referral_reward',
          expiresInDays: settings.coupon_expiry_days,
          codePrefix: 'THANKS',
          notes: `Referral reward for referral ${referral.id}`,
        },
        tx,
      );

      await tx`
        update referrals
           set status = 'rewarded',
               qualified_at = coalesce(qualified_at, now()),
               rewarded_at = now(),
               reward_coupon_id = ${coupon.id}
         where id = ${referral.id}
      `;
      rewarded++;
    });
  }

  return { rewarded, skipped };
}

/**
 * The welcome offer a referred customer gets on their first order.
 *
 * Evaluated as a *synthetic* coupon so the quote endpoint can price it on every
 * keystroke without writing rows. It is materialised into a real coupon —
 * and redeemed — only when the order is actually placed, by
 * `materialiseSignupReward` below.
 */
export interface SignupOffer {
  ok: boolean;
  coupon: PricingCoupon | null;
  reason: string | null;
}

export const SIGNUP_REWARD_ID = 'referral-signup-pending';

export async function evaluateSignupOffer(
  code: string,
  ctx: { customerId: string | null; email: string | null; phone: string | null },
  tx: Db = db,
): Promise<SignupOffer> {
  const clean = code.trim().toUpperCase();
  if (!clean) return { ok: false, coupon: null, reason: null };

  const [referrer] = await tx<{ id: string; email: string | null; phone: string | null }[]>`
    select id, email, phone from customers where upper(referral_code) = upper(${clean})
  `;
  if (!referrer) return { ok: false, coupon: null, reason: 'That referral code is not valid.' };

  // Self-referral. A guest has no account yet, so identity is also matched on
  // the contact details they are ordering with — otherwise anyone could paste
  // their own code in while checking out as a guest.
  const isSelf =
    referrer.id === ctx.customerId ||
    (Boolean(ctx.phone) && referrer.phone === ctx.phone) ||
    (Boolean(ctx.email) && referrer.email?.toLowerCase() === ctx.email?.toLowerCase());
  if (isSelf) {
    return { ok: false, coupon: null, reason: 'You cannot use your own referral code.' };
  }

  // The welcome offer is for genuinely new customers. countPriorOrders matches
  // on phone and email as well as account, so a recycled address does not work.
  const prior = await countPriorOrders({ ...ctx });
  if (prior > 0) {
    return { ok: false, coupon: null, reason: 'Referral offers are for first orders only.' };
  }

  const settings = await getSettings();
  return {
    ok: true,
    reason: null,
    coupon: {
      id: SIGNUP_REWARD_ID,
      code: clean,
      type: settings.referral_signup_reward_type as CouponType,
      value: settings.referral_signup_reward_value,
      min_subtotal_cents: 0,
    },
  };
}

/** Turn an accepted signup offer into a real, redeemable coupon row. */
export async function materialiseSignupReward(
  customerId: string,
  referralCode: string,
  tx: Db = db,
): Promise<string> {
  const settings = await getSettings();
  const coupon = await issueCoupon(
    {
      type: settings.referral_signup_reward_type as CouponType,
      value: settings.referral_signup_reward_value,
      customerId,
      source: 'referral_signup',
      expiresInDays: settings.coupon_expiry_days,
      codePrefix: 'WELCOME',
      notes: `Welcome offer from referral code ${referralCode.toUpperCase()}`,
    },
    tx,
  );
  return coupon.id;
}
