import { cookies } from 'next/headers';
import { getDrinks, getIngredients } from '@/lib/menu';
import { getSettings } from '@/lib/settings';
import { resolveQuote } from '@/lib/orders';
import { getCurrentCustomer } from '@/lib/auth';
import { sql } from '@/lib/db';
import { buildReorder } from '@/lib/account';
import OrderFlow from '@/components/OrderFlow';
import type { Drink, Ingredient } from '@/lib/types';

// The storefront reflects live stock, hours and the kill switch, so it is
// always rendered fresh rather than served from a static cache.
export const dynamic = 'force-dynamic';

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  // The ?ref parameter wins, but /r/CODE also drops a 30-day cookie so the
  // attribution survives the visitor wandering off and coming back later.
  const cookieStore = await cookies();
  const referralCode =
    (typeof params.ref === 'string' ? params.ref : null) ??
    cookieStore.get('referral_code')?.value ??
    null;
  const cancelled = typeof params.cancelled === 'string' ? params.cancelled : null;
  const reorderOf = typeof params.reorder === 'string' ? params.reorder : null;

  let ingredients: Ingredient[] = [];
  let drinks: Drink[] = [];
  let settings;
  let availability = null;
  let dbError: string | null = null;

  try {
    [ingredients, drinks, settings] = await Promise.all([
      getIngredients(),
      getDrinks(),
      getSettings(),
    ]);
    // An empty cart still tells us whether the shop is open and how full the
    // slots are, which the flow needs before the first item is chosen.
    const quote = await resolveQuote({ cart: { signatures: [], drinks: [] } });
    availability = quote.availability;
  } catch (err) {
    console.error('[home] could not load the storefront:', err);
    dbError = 'We could not load the menu just now. Please refresh in a moment.';
    settings = await getSettings().catch(() => null);
  }

  const customer = await getCurrentCustomer().catch(() => null);

  // One-tap reorder: rebuild the previous cart, removals and all. Scoped to the
  // customer who placed it, so an order number alone reveals nothing.
  const reorder = reorderOf
    ? await buildReorder(customer?.id ?? null, reorderOf).catch(() => null)
    : null;
  const savedAddresses = customer
    ? await sql<
        {
          id: string; nickname: string | null; line1: string; line2: string | null;
          city: string; state: string; postal_code: string; delivery_notes: string | null;
        }[]
      >`
        select id, nickname, line1, line2, city, state, postal_code, delivery_notes
          from addresses where customer_id = ${customer.id}
          order by is_default desc, created_at desc limit 10
      `.catch(() => [])
    : [];

  if (!settings || dbError) {
    return (
      <main id="main" className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5">
        <h1 className="text-2xl font-bold">We will be right back</h1>
        <p className="mt-2 text-stone-600 dark:text-stone-300">
          {dbError ?? 'The site is not configured yet.'}
        </p>
      </main>
    );
  }

  return (
    <OrderFlow
      settings={{
        businessName: settings.business_name,
        itemName: settings.signature_item_name,
        itemBlurb: settings.signature_item_blurb,
        itemPriceCents: settings.signature_item_price_cents,
        itemImage: settings.signature_item_image,
        tipsEnabled: settings.tips_enabled,
        tipPresetsBps: settings.tip_presets_bps,
        cashEnabled: settings.cash_on_delivery_enabled,
        instructionsMax: settings.special_instructions_max,
        schedulingEnabled: settings.scheduling_enabled,
        timezone: settings.timezone,
      }}
      ingredients={ingredients}
      drinks={drinks}
      initialAvailability={availability}
      referralCode={referralCode}
      cancelledOrder={cancelled}
      reorder={reorder}
      account={
        customer
          ? {
              name: customer.name,
              email: customer.email,
              phone: customer.phone,
              addresses: savedAddresses,
            }
          : null
      }
    />
  );
}
