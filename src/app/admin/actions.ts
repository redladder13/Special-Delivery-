'use server';

import { revalidatePath } from 'next/cache';
import { sql } from '@/lib/db';
import { requireOperator } from '@/lib/auth';
import { getSettings, updateSettings, SETTING_DEFAULTS, type SettingKey } from '@/lib/settings';
import { issueCoupon } from '@/lib/coupons';
import type { CouponType } from '@/lib/types';

/**
 * Admin mutations, as server actions so each form posts without a bespoke API
 * route. Every one re-checks the operator role — a server action is a public
 * endpoint, not a private function.
 */

function num(form: FormData, key: string): number | null {
  const raw = form.get(key);
  if (raw == null || raw === '') return null;
  const n = Number(String(raw).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function dollarsToCents(form: FormData, key: string): number | null {
  const value = num(form, key);
  return value == null ? null : Math.round(value * 100);
}

/** The kill switch. Deliberately its own action so it is one tap on a phone. */
export async function toggleClosedNow(closed: boolean) {
  const operator = await requireOperator(['admin', 'kitchen']);
  await updateSettings({ closed_now: closed }, operator.email);
  revalidatePath('/admin');
  revalidatePath('/');
}

export async function saveSettings(form: FormData) {
  const operator = await requireOperator(['admin']);

  const patch: Partial<Record<SettingKey, unknown>> = {};
  const RANGES: Partial<Record<SettingKey, [number, number]>> = {
    signature_item_price_cents: [0, 100000], delivery_fee_cents: [0, 100000],
    min_subtotal_cents: [0, 100000], free_delivery_over_cents: [0, 1000000],
    tax_rate_bps: [0, 3000], max_orders_per_slot: [1, 200],
    slot_minutes: [5, 120], prep_minutes: [0, 240],
    default_eta_minutes: [0, 480], max_radius_miles: [0, 100],
    coupon_expiry_days: [1, 3650], refund_window_hours: [0, 720],
    referral_rewards_per_day: [0, 1000], scheduling_horizon_days: [1, 14],
  };
  const setNumber = (key: SettingKey, value: number | null) => {
    if (value == null) return;
    const range = RANGES[key];
    patch[key] = range ? Math.min(range[1], Math.max(range[0], value)) : value;
  };

  setNumber('signature_item_price_cents', dollarsToCents(form, 'item_price'));
  setNumber('delivery_fee_cents', dollarsToCents(form, 'delivery_fee'));
  setNumber('min_subtotal_cents', dollarsToCents(form, 'min_subtotal'));
  setNumber('free_delivery_over_cents', dollarsToCents(form, 'free_delivery_over'));
  setNumber('tax_rate_bps', num(form, 'tax_rate_bps'));
  setNumber('max_orders_per_slot', num(form, 'max_orders_per_slot'));
  setNumber('slot_minutes', num(form, 'slot_minutes'));
  setNumber('prep_minutes', num(form, 'prep_minutes'));
  setNumber('default_eta_minutes', num(form, 'default_eta_minutes'));
  setNumber('max_radius_miles', num(form, 'max_radius_miles'));
  setNumber('coupon_expiry_days', num(form, 'coupon_expiry_days'));
  setNumber('refund_window_hours', num(form, 'refund_window_hours'));
  setNumber('referral_rewards_per_day', num(form, 'referral_rewards_per_day'));
  setNumber('scheduling_horizon_days', num(form, 'scheduling_horizon_days'));

  patch.business_name = String(form.get('business_name') ?? SETTING_DEFAULTS.business_name);
  patch.signature_item_name = String(form.get('item_name') ?? SETTING_DEFAULTS.signature_item_name);
  patch.signature_item_blurb = String(form.get('item_blurb') ?? '');
  patch.closed_message = String(form.get('closed_message') ?? SETTING_DEFAULTS.closed_message);

  patch.tips_enabled = form.get('tips_enabled') === 'on';
  patch.cash_on_delivery_enabled = form.get('cash_enabled') === 'on';
  patch.scheduling_enabled = form.get('scheduling_enabled') === 'on';
  patch.sms_enabled = form.get('sms_enabled') === 'on';
  patch.email_enabled = form.get('email_enabled') === 'on';

  const provider = String(form.get('geocoding_provider') ?? 'none');
  if (['google', 'mapbox', 'none'].includes(provider)) patch.geocoding_provider = provider;

  await updateSettings(patch, operator.email);
  revalidatePath('/admin/settings');
  revalidatePath('/');
}

export async function setZoneEnabled(zoneId: string, enabled: boolean) {
  await requireOperator(['admin']);
  await sql`update zones set enabled = ${enabled} where id = ${zoneId}`;
  revalidatePath('/admin/settings');
}

export async function saveZone(form: FormData) {
  await requireOperator(['admin']);
  const id = String(form.get('zone_id') ?? '');
  if (!id) return;

  const fee = form.get('delivery_fee') === '' ? null : Math.round(Number(form.get('delivery_fee')) * 100);
  const min = form.get('min_subtotal') === '' ? null : Math.round(Number(form.get('min_subtotal')) * 100);
  const eta = form.get('eta_minutes') === '' ? null : Number(form.get('eta_minutes'));

  await sql`
    update zones
       set delivery_fee_cents = ${Number.isFinite(fee as number) ? fee : null},
           min_subtotal_cents = ${Number.isFinite(min as number) ? min : null},
           eta_minutes        = ${Number.isFinite(eta as number) ? eta : null}
     where id = ${id}
  `;
  revalidatePath('/admin/settings');
}

export async function setHours(form: FormData) {
  await requireOperator(['admin']);
  for (let weekday = 0; weekday < 7; weekday++) {
    const closed = form.get(`closed_${weekday}`) === 'on';
    const open = String(form.get(`open_${weekday}`) ?? '11:00');
    const close = String(form.get(`close_${weekday}`) ?? '21:00');
    await sql`
      insert into business_hours (weekday, is_closed, open_time, close_time)
      values (${weekday}, ${closed}, ${open}, ${close})
      on conflict (weekday) do update
        set is_closed = excluded.is_closed,
            open_time = excluded.open_time,
            close_time = excluded.close_time
    `;
  }
  revalidatePath('/admin/settings');
  revalidatePath('/');
}

export async function saveIngredient(form: FormData) {
  await requireOperator(['admin']);
  const id = String(form.get('ingredient_id') ?? '');
  const name = String(form.get('name') ?? '').trim();
  if (!name) return;

  const removable = form.get('is_removable') === 'on';
  const allergen = form.get('is_allergen') === 'on';
  const note = String(form.get('allergen_note') ?? '').trim() || null;
  const sort = Number(form.get('sort_order') ?? 0) || 0;

  if (id) {
    await sql`
      update ingredients
         set name = ${name}, is_removable = ${removable}, is_allergen = ${allergen},
             allergen_note = ${note}, sort_order = ${sort}
       where id = ${id}
    `;
  } else {
    await sql`
      insert into ingredients (name, is_removable, is_allergen, allergen_note, sort_order)
      values (${name}, ${removable}, ${allergen}, ${note}, ${sort})
    `;
  }
  revalidatePath('/admin/settings');
  revalidatePath('/');
}

export async function retireIngredient(id: string) {
  await requireOperator(['admin']);
  // Deactivated rather than deleted: historical orders reference it, and the
  // removal snapshots on past tickets must stay readable.
  await sql`update ingredients set active = false where id = ${id}`;
  revalidatePath('/admin/settings');
  revalidatePath('/');
}

export async function saveDrink(form: FormData) {
  await requireOperator(['admin']);
  const id = String(form.get('drink_id') ?? '');
  const name = String(form.get('name') ?? '').trim();
  if (!name) return;

  const size = String(form.get('size') ?? '').trim() || null;
  const price = Math.round(Number(form.get('price') ?? 0) * 100);
  const inStock = form.get('in_stock') === 'on';
  const sort = Number(form.get('sort_order') ?? 0) || 0;
  if (!Number.isFinite(price) || price < 0) return;

  if (id) {
    await sql`
      update drinks set name = ${name}, size = ${size}, price_cents = ${price},
                        in_stock = ${inStock}, sort_order = ${sort}
       where id = ${id}
    `;
  } else {
    await sql`
      insert into drinks (name, size, price_cents, in_stock, sort_order)
      values (${name}, ${size}, ${price}, ${inStock}, ${sort})
    `;
  }
  revalidatePath('/admin/settings');
  revalidatePath('/');
}

export async function setDrinkStock(id: string, inStock: boolean) {
  await requireOperator(['admin', 'kitchen']);
  await sql`update drinks set in_stock = ${inStock} where id = ${id}`;
  revalidatePath('/admin/settings');
  revalidatePath('/');
}

export async function createCoupon(form: FormData) {
  const operator = await requireOperator(['admin']);
  const type = String(form.get('type') ?? 'dollar_off') as CouponType;
  if (!['free_item', 'percent_off', 'dollar_off', 'free_delivery'].includes(type)) return;

  // percent_off is entered as a percentage and stored as basis points;
  // dollar_off is entered in dollars and stored as cents.
  const rawValue = Number(form.get('value') ?? 0) || 0;
  const value =
    type === 'percent_off' ? Math.round(rawValue * 100)
    : type === 'dollar_off' ? Math.round(rawValue * 100)
    : Math.max(1, Math.round(rawValue));

  const settings = await getSettings();
  await issueCoupon({
    type,
    value,
    minSubtotalCents: Math.round((Number(form.get('min_subtotal') ?? 0) || 0) * 100),
    maxUsesTotal: form.get('max_uses') ? Number(form.get('max_uses')) : null,
    maxUsesPerCustomer: Number(form.get('max_uses_per_customer') ?? 1) || 1,
    firstOrderOnly: form.get('first_order_only') === 'on',
    expiresInDays: Number(form.get('expires_in_days') ?? settings.coupon_expiry_days) || null,
    source: 'promo',
    codePrefix: String(form.get('prefix') ?? 'RV').toUpperCase().slice(0, 8),
    notes: `Created by ${operator.email}`,
  });
  revalidatePath('/admin/settings');
}

export async function setCouponActive(id: string, active: boolean) {
  await requireOperator(['admin']);
  await sql`update coupons set active = ${active} where id = ${id}`;
  revalidatePath('/admin/settings');
}
