'use client';

import { formatCents } from '@/lib/money';
import type { Drink } from '@/lib/types';

/** Optional add-ons. Out-of-stock drinks stay visible but cannot be added, so
 *  the customer is not left wondering where something went. */
export default function DrinkPicker({
  drinks,
  quantities,
  onChange,
}: {
  drinks: Drink[];
  quantities: Record<string, number>;
  onChange: (drinkId: string, quantity: number) => void;
}) {
  if (drinks.length === 0) return null;

  return (
    <section aria-labelledby="drinks-heading" className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-800">
      <h2 id="drinks-heading" className="text-lg font-semibold">
        Anything to drink?
      </h2>
      <ul className="mt-3 space-y-2">
        {drinks.map((drink) => {
          const quantity = quantities[drink.id] ?? 0;
          return (
            <li
              key={drink.id}
              className="flex items-center gap-3 rounded-xl border border-stone-200 p-3 dark:border-stone-700"
            >
              <div className="flex-1">
                <p className="font-medium">
                  {drink.name}
                  {!drink.in_stock && (
                    <span className="ml-2 rounded bg-stone-200 px-1.5 py-0.5 text-xs font-semibold uppercase dark:bg-stone-700">
                      Sold out
                    </span>
                  )}
                </p>
                <p className="text-sm text-stone-600 dark:text-stone-300">
                  {drink.size ? `${drink.size} · ` : ''}
                  {formatCents(drink.price_cents)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={quantity === 0}
                  onClick={() => onChange(drink.id, quantity - 1)}
                  aria-label={`Remove one ${drink.name}`}
                  className="h-11 w-11 rounded-full ring-1 ring-stone-300 disabled:opacity-40 dark:ring-stone-700"
                >
                  −
                </button>
                <output
                  aria-live="polite"
                  aria-label={`${quantity} ${drink.name}`}
                  className="w-6 text-center tabular-nums"
                >
                  {quantity}
                </output>
                <button
                  type="button"
                  disabled={!drink.in_stock}
                  onClick={() => onChange(drink.id, quantity + 1)}
                  aria-label={`Add one ${drink.name}`}
                  className="h-11 w-11 rounded-full bg-stone-900 text-white disabled:opacity-40 dark:bg-white dark:text-stone-900"
                >
                  +
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
