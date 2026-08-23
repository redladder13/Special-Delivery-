import 'server-only';
import { sql } from './db';

/**
 * Operator-tunable configuration.
 *
 * These defaults mirror db/migrations/0002_seed.sql so the app still boots if a
 * key is missing, but the database is the source of truth at runtime — the
 * operator changes fees, hours and kill switches from /admin/settings with no
 * deploy. Values marked [DECIDE] are business decisions still open; they are
 * configurable on purpose rather than guessed in code.
 */
export const SETTING_DEFAULTS = {
  business_name: 'Medford Signature',
  signature_item_name: 'The Signature',
  signature_item_blurb:
    'One thing, done properly. Built fresh, delivered across the Rogue Valley.',
  signature_item_price_cents: 500,
  signature_item_image: '/signature.svg',

  tax_rate_bps: 0, // [DECIDE] Oregon has no sales tax; line hidden when 0.

  tips_enabled: true, // [DECIDE]
  tip_presets_bps: [1500, 1800, 2000] as number[],

  delivery_fee_cents: 500,
  min_subtotal_cents: 0, // no minimum: a single item is a valid order
  free_delivery_over_cents: 0, // 0 disables

  slot_minutes: 15,
  max_orders_per_slot: 12, // [DECIDE]
  prep_minutes: 20,
  default_eta_minutes: 40,
  eta_window_padding_minutes: 10,

  cash_on_delivery_enabled: false, // [DECIDE]

  closed_now: false,
  closed_message: 'We are closed right now.',
  scheduling_enabled: true,
  scheduling_horizon_days: 3,
  timezone: 'America/Los_Angeles',

  origin_lat: 42.3265,
  origin_lng: -122.8756,
  max_radius_miles: 18,
  geocoding_provider: 'none' as 'google' | 'mapbox' | 'none',

  referral_signup_reward_type: 'free_item' as 'free_item' | 'dollar_off', // [DECIDE]
  referral_signup_reward_value: 1, // [DECIDE]
  referral_reward_type: 'free_item' as 'free_item' | 'dollar_off', // [DECIDE]
  referral_reward_value: 1, // [DECIDE]
  coupon_expiry_days: 90, // [DECIDE]
  referral_rewards_per_day: 5,
  refund_window_hours: 24,

  sms_enabled: true,
  email_enabled: true,
  special_instructions_max: 200,
};

export type Settings = typeof SETTING_DEFAULTS;
export type SettingKey = keyof Settings;

type CacheEntry = { value: Settings; expires: number };
let cache: CacheEntry | null = null;

/** Settings are read on nearly every request; a short TTL keeps that cheap
 *  while still letting an operator's change show up within seconds. */
const TTL_MS = 5_000;

export async function getSettings(force = false): Promise<Settings> {
  if (!force && cache && cache.expires > Date.now()) return cache.value;

  const merged: Settings = { ...SETTING_DEFAULTS };
  try {
    const rows = await sql<{ key: string; value: unknown }[]>`
      select key, value from app_settings
    `;
    for (const row of rows) {
      if (row.key in merged) {
        (merged as Record<string, unknown>)[row.key] = coerce(
          row.value,
          SETTING_DEFAULTS[row.key as SettingKey],
        );
      }
    }
  } catch (err) {
    // A settings read must never take the storefront down; fall back to
    // defaults and let the health check surface the real problem.
    console.error('[settings] falling back to defaults:', err);
  }

  cache = { value: merged, expires: Date.now() + TTL_MS };
  return merged;
}

export async function updateSettings(
  patch: Partial<Record<SettingKey, unknown>>,
  actor: string,
): Promise<void> {
  const entries = Object.entries(patch).filter(([key]) => key in SETTING_DEFAULTS);
  if (entries.length === 0) return;

  await sql.begin(async (tx) => {
    for (const [key, value] of entries) {
      // `sql.json` hands postgres.js the value to encode once. Passing
      // JSON.stringify(...) here instead would double-encode: the driver sees a
      // JS string, JSON-encodes it again, and `true` lands as the jsonb string
      // "true" — which is truthy either way, so a broken kill switch would look
      // fine right up until it failed to close the shop.
      await tx`
        insert into app_settings (key, value, updated_at, updated_by)
        values (${key}, ${sql.json(value as never)}, now(), ${actor})
        on conflict (key) do update
          set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by
      `;
    }
  });
  cache = null;
}

export function invalidateSettingsCache() {
  cache = null;
}

/**
 * Force a stored value into the shape of its default.
 *
 * Settings can be edited by hand in the database, and older rows may predate a
 * type change. A setting arriving as "true" or "399" should still behave like
 * the boolean or number the code expects, rather than silently being truthy.
 */
function coerce(value: unknown, fallback: unknown): unknown {
  if (value === null || value === undefined) return fallback;

  if (typeof fallback === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (value === 'true') return true;
    if (value === 'false') return false;
    return fallback;
  }

  if (typeof fallback === 'number') {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  if (Array.isArray(fallback)) return Array.isArray(value) ? value : fallback;

  if (typeof fallback === 'string') return typeof value === 'string' ? value : String(value);

  return value;
}
