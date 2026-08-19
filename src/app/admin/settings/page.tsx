import { requireOperator } from '@/lib/auth';
import { sql } from '@/lib/db';
import { getSettings } from '@/lib/settings';
import { getBusinessHours, getDrinks, getIngredients, getZones } from '@/lib/menu';
import {
  createCoupon, saveDrink, saveIngredient, saveSettings, saveZone, setHours,
} from '../actions';
import ClosedSwitch from '@/components/ClosedSwitch';
import ToggleButton from '@/components/ToggleButton';
import { formatCents } from '@/lib/money';
import type { CouponRecord } from '@/lib/types';

export const dynamic = 'force-dynamic';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const field =
  'mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-base dark:border-stone-700 dark:bg-stone-950';
const card =
  'rounded-2xl border border-stone-200 bg-white p-4 dark:border-stone-800 dark:bg-stone-900';

export default async function SettingsPage() {
  await requireOperator(['admin']);

  const [settings, zones, hours, ingredients, drinks, coupons] = await Promise.all([
    getSettings(true),
    getZones(),
    getBusinessHours(),
    getIngredients(),
    getDrinks(),
    sql<CouponRecord[]>`select * from coupons order by created_at desc limit 30`,
  ]);

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-3 py-5">
      <h1 className="text-xl font-bold">Settings</h1>

      <section className={card}>
        <h2 className="text-lg font-semibold">Right now</h2>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
          The kill switch stops new ASAP orders immediately. Scheduled ordering stays open
          so customers can still book the next window.
        </p>
        <ClosedSwitch closed={settings.closed_now} />
      </section>

      {/* --- Store, pricing and delivery ---------------------------------- */}
      <form action={saveSettings} className={card}>
        <h2 className="text-lg font-semibold">Store, pricing and delivery</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium">
            Business name
            <input name="business_name" defaultValue={settings.business_name} className={field} />
          </label>
          <label className="block text-sm font-medium">
            Item name
            <input name="item_name" defaultValue={settings.signature_item_name} className={field} />
          </label>
          <label className="block text-sm font-medium sm:col-span-2">
            Item blurb
            <input name="item_blurb" defaultValue={settings.signature_item_blurb} className={field} />
          </label>

          <label className="block text-sm font-medium">
            Item price ($)
            <input name="item_price" type="number" step="0.01" min="0"
              defaultValue={(settings.signature_item_price_cents / 100).toFixed(2)} className={field} />
          </label>
          <label className="block text-sm font-medium">
            Delivery fee ($)
            <input name="delivery_fee" type="number" step="0.01" min="0"
              defaultValue={(settings.delivery_fee_cents / 100).toFixed(2)} className={field} />
          </label>
          <label className="block text-sm font-medium">
            Order minimum ($)
            <input name="min_subtotal" type="number" step="0.01" min="0"
              defaultValue={(settings.min_subtotal_cents / 100).toFixed(2)} className={field} />
          </label>
          <label className="block text-sm font-medium">
            Free delivery over ($, 0 = off)
            <input name="free_delivery_over" type="number" step="0.01" min="0"
              defaultValue={(settings.free_delivery_over_cents / 100).toFixed(2)} className={field} />
          </label>
          <label className="block text-sm font-medium">
            Tax rate (basis points)
            <input name="tax_rate_bps" type="number" min="0" max="10000"
              defaultValue={settings.tax_rate_bps} className={field} />
            <span className="mt-1 block text-xs font-normal text-stone-500 dark:text-stone-400">
              0 for Oregon. The tax line is hidden from customers when this is 0.
            </span>
          </label>
          <label className="block text-sm font-medium">
            Geocoding provider
            <select name="geocoding_provider" defaultValue={settings.geocoding_provider} className={field}>
              <option value="none">None — city/ZIP allowlist only</option>
              <option value="google">Google Maps</option>
              <option value="mapbox">Mapbox</option>
            </select>
          </label>
          <label className="block text-sm font-medium">
            Service radius (miles)
            <input name="max_radius_miles" type="number" min="0"
              defaultValue={settings.max_radius_miles} className={field} />
          </label>

          <label className="block text-sm font-medium">
            Kitchen prep (minutes)
            <input name="prep_minutes" type="number" min="0" defaultValue={settings.prep_minutes} className={field} />
          </label>
          <label className="block text-sm font-medium">
            Default door-to-door (minutes)
            <input name="default_eta_minutes" type="number" min="0"
              defaultValue={settings.default_eta_minutes} className={field} />
          </label>
          <label className="block text-sm font-medium">
            Slot width (minutes)
            <input name="slot_minutes" type="number" min="5" defaultValue={settings.slot_minutes} className={field} />
          </label>
          <label className="block text-sm font-medium">
            Max open orders per slot
            <input name="max_orders_per_slot" type="number" min="1"
              defaultValue={settings.max_orders_per_slot} className={field} />
          </label>
          <label className="block text-sm font-medium">
            Scheduling horizon (days)
            <input name="scheduling_horizon_days" type="number" min="0"
              defaultValue={settings.scheduling_horizon_days} className={field} />
          </label>
          <label className="block text-sm font-medium">
            Coupon expiry (days)
            <input name="coupon_expiry_days" type="number" min="0"
              defaultValue={settings.coupon_expiry_days} className={field} />
          </label>
          <label className="block text-sm font-medium">
            Refund window (hours)
            <input name="refund_window_hours" type="number" min="0"
              defaultValue={settings.refund_window_hours} className={field} />
            <span className="mt-1 block text-xs font-normal text-stone-500 dark:text-stone-400">
              Referral rewards are only paid once a delivery is this old.
            </span>
          </label>
          <label className="block text-sm font-medium">
            Referral rewards per account per day
            <input name="referral_rewards_per_day" type="number" min="1"
              defaultValue={settings.referral_rewards_per_day} className={field} />
          </label>
          <label className="block text-sm font-medium sm:col-span-2">
            Closed message
            <input name="closed_message" defaultValue={settings.closed_message} className={field} />
          </label>
        </div>

        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {([
            ['tips_enabled', 'Show tip presets', settings.tips_enabled],
            ['cash_enabled', 'Offer cash on delivery', settings.cash_on_delivery_enabled],
            ['scheduling_enabled', 'Allow scheduled orders', settings.scheduling_enabled],
            ['sms_enabled', 'Send SMS updates', settings.sms_enabled],
            ['email_enabled', 'Send email updates', settings.email_enabled],
          ] as const).map(([name, label, checked]) => (
            <label key={name} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name={name} defaultChecked={checked} className="h-5 w-5" />
              {label}
            </label>
          ))}
        </div>

        <button type="submit" className="mt-4 min-h-11 rounded-xl bg-brand-600 px-4 font-semibold text-white">
          Save settings
        </button>
      </form>

      {/* --- Hours --------------------------------------------------------- */}
      <form action={setHours} className={card}>
        <h2 className="text-lg font-semibold">Opening hours</h2>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
          Times are local ({settings.timezone}). A closing time at or before the opening time
          means the shop closes after midnight.
        </p>
        <ul className="mt-3 space-y-2">
          {hours.map((day) => (
            <li key={day.weekday} className="flex flex-wrap items-center gap-2">
              <span className="w-24 text-sm font-medium">{WEEKDAYS[day.weekday]}</span>
              <label className="flex items-center gap-1 text-sm">
                <input type="checkbox" name={`closed_${day.weekday}`} defaultChecked={day.is_closed} className="h-5 w-5" />
                Closed
              </label>
              <label className="text-sm">
                <span className="sr-only">{WEEKDAYS[day.weekday]} opening time</span>
                <input type="time" name={`open_${day.weekday}`} defaultValue={day.open_time.slice(0, 5)}
                  className="rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
              </label>
              <span aria-hidden="true">to</span>
              <label className="text-sm">
                <span className="sr-only">{WEEKDAYS[day.weekday]} closing time</span>
                <input type="time" name={`close_${day.weekday}`} defaultValue={day.close_time.slice(0, 5)}
                  className="rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
              </label>
            </li>
          ))}
        </ul>
        <button type="submit" className="mt-4 min-h-11 rounded-xl bg-brand-600 px-4 font-semibold text-white">
          Save hours
        </button>
      </form>

      {/* --- Zones --------------------------------------------------------- */}
      <section className={card}>
        <h2 className="text-lg font-semibold">Delivery zones</h2>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
          Switching a town off stops orders from it immediately, and the service radius
          will not quietly serve it anyway. Blank fee, minimum or ETA falls back to the
          store default.
        </p>
        <ul className="mt-3 space-y-2">
          {zones.map((zone) => (
            <li key={zone.id} className="rounded-xl border border-stone-200 p-3 dark:border-stone-700">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{zone.name}</p>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    {zone.postal_codes.join(', ') || 'no ZIPs'} · {zone.city_names.join(', ')}
                  </p>
                </div>
                <ToggleButton
                  id={zone.id}
                  enabled={zone.enabled}
                  kind="zone"
                  label={`${zone.name} delivery`}
                />
              </div>
              <form action={saveZone} className="mt-2 flex flex-wrap items-end gap-2">
                <input type="hidden" name="zone_id" value={zone.id} />
                <label className="text-xs font-medium">
                  Fee ($)
                  <input name="delivery_fee" type="number" step="0.01" min="0"
                    defaultValue={zone.delivery_fee_cents != null ? (zone.delivery_fee_cents / 100).toFixed(2) : ''}
                    className="mt-1 w-24 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
                </label>
                <label className="text-xs font-medium">
                  Minimum ($)
                  <input name="min_subtotal" type="number" step="0.01" min="0"
                    defaultValue={zone.min_subtotal_cents != null ? (zone.min_subtotal_cents / 100).toFixed(2) : ''}
                    className="mt-1 w-24 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
                </label>
                <label className="text-xs font-medium">
                  ETA (min)
                  <input name="eta_minutes" type="number" min="0" defaultValue={zone.eta_minutes ?? ''}
                    className="mt-1 w-20 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
                </label>
                <button type="submit" className="min-h-9 rounded-lg border border-stone-300 px-3 text-sm font-medium dark:border-stone-700">
                  Save
                </button>
              </form>
            </li>
          ))}
        </ul>
      </section>

      {/* --- Ingredients --------------------------------------------------- */}
      <section className={card}>
        <h2 className="text-lg font-semibold">Standard ingredients</h2>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
          Customers see this list with everything checked. Mark the base non-removable so it
          cannot be unchecked, and flag allergens so the note shows on the item.
        </p>
        <ul className="mt-3 space-y-2">
          {ingredients.map((ingredient) => (
            <li key={ingredient.id}>
              <form action={saveIngredient} className="flex flex-wrap items-end gap-2 rounded-xl border border-stone-200 p-2 dark:border-stone-700">
                <input type="hidden" name="ingredient_id" value={ingredient.id} />
                <label className="text-xs font-medium">
                  Name
                  <input name="name" defaultValue={ingredient.name}
                    className="mt-1 w-40 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
                </label>
                <label className="text-xs font-medium">
                  Allergen note
                  <input name="allergen_note" defaultValue={ingredient.allergen_note ?? ''}
                    className="mt-1 w-40 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
                </label>
                <label className="text-xs font-medium">
                  Order
                  <input name="sort_order" type="number" defaultValue={ingredient.sort_order}
                    className="mt-1 w-16 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
                </label>
                <label className="flex items-center gap-1 text-xs">
                  <input type="checkbox" name="is_removable" defaultChecked={ingredient.is_removable} className="h-4 w-4" />
                  Removable
                </label>
                <label className="flex items-center gap-1 text-xs">
                  <input type="checkbox" name="is_allergen" defaultChecked={ingredient.is_allergen} className="h-4 w-4" />
                  Allergen
                </label>
                <button type="submit" className="min-h-9 rounded-lg border border-stone-300 px-3 text-sm font-medium dark:border-stone-700">
                  Save
                </button>
              </form>
            </li>
          ))}
        </ul>

        <form action={saveIngredient} className="mt-3 flex flex-wrap items-end gap-2 border-t border-stone-200 pt-3 dark:border-stone-700">
          <label className="text-xs font-medium">
            Add an ingredient
            <input name="name" placeholder="Name" required
              className="mt-1 w-40 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
          </label>
          <label className="flex items-center gap-1 text-xs">
            <input type="checkbox" name="is_removable" defaultChecked className="h-4 w-4" />
            Removable
          </label>
          <button type="submit" className="min-h-9 rounded-lg bg-brand-600 px-3 text-sm font-semibold text-white">
            Add
          </button>
        </form>
      </section>

      {/* --- Drinks -------------------------------------------------------- */}
      <section className={card}>
        <h2 className="text-lg font-semibold">Drinks</h2>
        <ul className="mt-3 space-y-2">
          {drinks.map((drink) => (
            <li key={drink.id} className="flex flex-wrap items-center gap-2">
              <form action={saveDrink} className="flex flex-1 flex-wrap items-end gap-2 rounded-xl border border-stone-200 p-2 dark:border-stone-700">
                <input type="hidden" name="drink_id" value={drink.id} />
                <label className="text-xs font-medium">
                  Name
                  <input name="name" defaultValue={drink.name}
                    className="mt-1 w-32 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
                </label>
                <label className="text-xs font-medium">
                  Size
                  <input name="size" defaultValue={drink.size ?? ''}
                    className="mt-1 w-28 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
                </label>
                <label className="text-xs font-medium">
                  Price ($)
                  <input name="price" type="number" step="0.01" min="0"
                    defaultValue={(drink.price_cents / 100).toFixed(2)}
                    className="mt-1 w-20 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
                </label>
                <label className="text-xs font-medium">
                  Order
                  <input name="sort_order" type="number" defaultValue={drink.sort_order}
                    className="mt-1 w-16 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
                </label>
                <label className="flex items-center gap-1 text-xs">
                  <input type="checkbox" name="in_stock" defaultChecked={drink.in_stock} className="h-4 w-4" />
                  In stock
                </label>
                <button type="submit" className="min-h-9 rounded-lg border border-stone-300 px-3 text-sm font-medium dark:border-stone-700">
                  Save
                </button>
              </form>
            </li>
          ))}
        </ul>

        <form action={saveDrink} className="mt-3 flex flex-wrap items-end gap-2 border-t border-stone-200 pt-3 dark:border-stone-700">
          <label className="text-xs font-medium">
            Add a drink
            <input name="name" placeholder="Name" required
              className="mt-1 w-32 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
          </label>
          <label className="text-xs font-medium">
            Size
            <input name="size" className="mt-1 w-28 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
          </label>
          <label className="text-xs font-medium">
            Price ($)
            <input name="price" type="number" step="0.01" min="0" required
              className="mt-1 w-20 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
          </label>
          <label className="flex items-center gap-1 text-xs">
            <input type="checkbox" name="in_stock" defaultChecked className="h-4 w-4" />
            In stock
          </label>
          <button type="submit" className="min-h-9 rounded-lg bg-brand-600 px-3 text-sm font-semibold text-white">
            Add
          </button>
        </form>
      </section>

      {/* --- Coupons ------------------------------------------------------- */}
      <section className={card}>
        <h2 className="text-lg font-semibold">Coupons</h2>
        <form action={createCoupon} className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium">
            Type
            <select name="type" className="mt-1 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950">
              <option value="dollar_off">Dollars off</option>
              <option value="percent_off">Percent off</option>
              <option value="free_item">Free item(s)</option>
              <option value="free_delivery">Free delivery</option>
            </select>
          </label>
          <label className="text-xs font-medium">
            Value
            <input name="value" type="number" step="0.01" min="0" defaultValue="5"
              className="mt-1 w-24 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
            <span className="mt-1 block text-[10px] font-normal text-stone-500">
              $ for dollars off, % for percent off, count for free items
            </span>
          </label>
          <label className="text-xs font-medium">
            Minimum ($)
            <input name="min_subtotal" type="number" step="0.01" min="0" defaultValue="0"
              className="mt-1 w-24 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
          </label>
          <label className="text-xs font-medium">
            Max uses
            <input name="max_uses" type="number" min="1" placeholder="∞"
              className="mt-1 w-20 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
          </label>
          <label className="text-xs font-medium">
            Expires (days)
            <input name="expires_in_days" type="number" min="1" defaultValue={settings.coupon_expiry_days}
              className="mt-1 w-24 rounded-lg border border-stone-300 px-2 py-1 dark:border-stone-700 dark:bg-stone-950" />
          </label>
          <label className="flex items-center gap-1 text-xs">
            <input type="checkbox" name="first_order_only" className="h-4 w-4" />
            First order only
          </label>
          <button type="submit" className="min-h-9 rounded-lg bg-brand-600 px-3 text-sm font-semibold text-white">
            Create
          </button>
        </form>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Recently created coupons</caption>
            <thead>
              <tr className="border-b border-stone-200 dark:border-stone-700">
                <th scope="col" className="py-1 pr-3">Code</th>
                <th scope="col" className="py-1 pr-3">Type</th>
                <th scope="col" className="py-1 pr-3">Value</th>
                <th scope="col" className="py-1 pr-3">Used</th>
                <th scope="col" className="py-1 pr-3">Expires</th>
                <th scope="col" className="py-1">Active</th>
              </tr>
            </thead>
            <tbody>
              {coupons.map((coupon) => (
                <tr key={coupon.id} className="border-b border-stone-100 dark:border-stone-800">
                  <td className="py-1 pr-3 font-mono">{coupon.code}</td>
                  <td className="py-1 pr-3">{coupon.type.replace(/_/g, ' ')}</td>
                  <td className="py-1 pr-3 tabular-nums">
                    {coupon.type === 'percent_off'
                      ? `${coupon.value / 100}%`
                      : coupon.type === 'dollar_off'
                        ? formatCents(coupon.value)
                        : coupon.type === 'free_item'
                          ? `${coupon.value} item(s)`
                          : '—'}
                  </td>
                  <td className="py-1 pr-3 tabular-nums">
                    {coupon.times_used}
                    {coupon.max_uses_total ? ` / ${coupon.max_uses_total}` : ''}
                  </td>
                  <td className="py-1 pr-3">
                    {coupon.valid_until
                      ? new Date(coupon.valid_until).toLocaleDateString('en-US')
                      : 'never'}
                  </td>
                  <td className="py-1">
                    <ToggleButton id={coupon.id} enabled={coupon.active} kind="coupon" label={coupon.code} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
