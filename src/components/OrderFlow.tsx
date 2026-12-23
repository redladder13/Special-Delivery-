'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatCents } from '@/lib/money';
import type { Drink, Ingredient, SignatureLine } from '@/lib/types';
import AddressGate from './AddressGate';
import ItemBuilder from './ItemBuilder';
import DrinkPicker from './DrinkPicker';
import CheckoutPanel, { type ContactDetails } from './CheckoutPanel';
import type { QuoteResponse, StorefrontSettings, ValidatedAddress } from './types';

/**
 * The whole customer flow, on one page.
 *
 * The brief's constraint is that an order takes under 60 seconds, so there is
 * no menu browser, no cart page and no multi-step wizard — address, quantity,
 * removals, pay, in one scroll with a running total pinned to the bottom.
 */
export default function OrderFlow({
  settings,
  ingredients,
  drinks,
  initialAvailability,
  referralCode,
  cancelledOrder,
  reorder,
  account,
}: {
  settings: StorefrontSettings;
  ingredients: Ingredient[];
  drinks: Drink[];
  initialAvailability: QuoteResponse['availability'] | null;
  referralCode: string | null;
  cancelledOrder: string | null;
  reorder: { signatures: SignatureLine[]; drinks: { drinkId: string; quantity: number }[] } | null;
  account: {
    name: string | null;
    email: string | null;
    phone: string | null;
    addresses: {
      id: string; nickname: string | null; line1: string; line2: string | null;
      city: string; state: string; postal_code: string; delivery_notes: string | null;
    }[];
  } | null;
}) {
  const [address, setAddress] = useState<ValidatedAddress | null>(null);
  const [lines, setLines] = useState<SignatureLine[]>(reorder?.signatures ?? []);
  const [drinkQuantities, setDrinkQuantities] = useState<Record<string, number>>(() =>
    Object.fromEntries((reorder?.drinks ?? []).map((d) => [d.drinkId, d.quantity])),
  );
  const [couponCode, setCouponCode] = useState('');
  const [tipBps, setTipBps] = useState<number | null>(settings.tipsEnabled ? 1800 : null);
  const [customTipCents, setCustomTipCents] = useState<number | null>(null);
  const [instructions, setInstructions] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [scheduledFor, setScheduledFor] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'card' | 'cash'>('card');
  const [contact, setContact] = useState<ContactDetails>({
    name: account?.name ?? '',
    phone: account?.phone ?? '',
    email: account?.email ?? '',
  });

  const [quote, setQuote] = useState<QuoteResponse | null>(
    initialAvailability
      ? ({ availability: initialAvailability } as QuoteResponse)
      : null,
  );
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const builderRef = useRef<HTMLDivElement>(null);

  /**
   * Idempotency key for the next submit. It is tied to the *contents* of the
   * order: a double tap reuses it (so Stripe and our own unique index collapse
   * the two into one order), while a genuine edit mints a new one.
   */
  const cartSignature = useMemo(
    () =>
      JSON.stringify({
        lines: lines.map((l) => [l.removedIngredientIds.slice().sort(), l.specialInstructions]),
        drinkQuantities,
        address: address?.raw,
        couponCode,
        tipBps,
        customTipCents,
        scheduledFor,
        paymentMethod,
        instructions,
        contact,
        deliveryNotes,
      }),
    [lines, drinkQuantities, address, couponCode, tipBps, customTipCents, scheduledFor, paymentMethod, instructions, contact, deliveryNotes],
  );
  const idempotencyKeyRef = useRef<{ signature: string; key: string } | null>(null);
  const idempotencyKey = useMemo(() => {
    if (idempotencyKeyRef.current?.signature !== cartSignature) {
      idempotencyKeyRef.current = { signature: cartSignature, key: crypto.randomUUID() };
    }
    return idempotencyKeyRef.current.key;
  }, [cartSignature]);

  const drinkLines = useMemo(
    () =>
      Object.entries(drinkQuantities)
        .filter(([, quantity]) => quantity > 0)
        .map(([drinkId, quantity]) => ({ drinkId, quantity })),
    [drinkQuantities],
  );

  // --- Live quote -----------------------------------------------------------
  const fetchQuote = useCallback(async () => {
    try {
      const res = await fetch('/api/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cart: {
            signatures: lines.map((l) => ({
              key: l.key,
              removedIngredientIds: l.removedIngredientIds,
              specialInstructions: l.specialInstructions || undefined,
            })),
            drinks: drinkLines,
          },
          address: address
            ? {
                line1: address.line1, city: address.city, state: address.state,
                postal_code: address.postal_code, lat: address.lat, lng: address.lng,
              }
            : undefined,
          couponCode: couponCode.trim() || null,
          referralCode,
          tip: { tipBps, tipCents: customTipCents },
          scheduledFor,
        }),
      });
      const json = await res.json();
      if (json.ok) setQuote(json.data);
    } catch {
      // A failed quote leaves the last good totals on screen; the server
      // re-prices at checkout regardless, so this is never authoritative.
    }
  }, [lines, drinkLines, address, couponCode, referralCode, tipBps, customTipCents, scheduledFor]);

  useEffect(() => {
    const timer = setTimeout(fetchQuote, 250);
    return () => clearTimeout(timer);
  }, [fetchQuote]);

  // Move focus to the builder once the address clears, so keyboard and screen
  // reader users are not left at the top of the page.
  useEffect(() => {
    if (address) builderRef.current?.focus();
  }, [address]);

  const pricing = quote?.pricing;

  /**
   * Why the Pay button is disabled, in the order the customer should fix them.
   * A greyed-out button with no explanation is the single most confusing thing
   * a checkout can do — the customer assumes the order did not register.
   * null means nothing is blocking and the button is live.
   */
  const blockedReason: string | null = (() => {
    if (submitting || !address || lines.length === 0 || !pricing) return null;
    if (pricing.belowMinimum) {
      return `Add ${formatCents(pricing.amountToMinimumCents)} more to reach our ${formatCents(
        pricing.minSubtotalCents,
      )} minimum.`;
    }
    if (contact.name.trim().length === 0) return 'Add your name below to continue.';
    if (contact.phone.trim().length === 0) {
      return 'Add a mobile number below — the driver may need to reach you.';
    }
    return null;
  })();

  const canSubmit = !submitting && Boolean(address) && lines.length > 0 &&
    Boolean(pricing) && blockedReason === null;

  async function submit() {
    if (!address || submitting) return;
    setSubmitting(true);
    setSubmitError(null);

    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cart: {
            signatures: lines.map((l) => ({
              key: l.key,
              removedIngredientIds: l.removedIngredientIds,
              specialInstructions: l.specialInstructions || undefined,
            })),
            drinks: drinkLines,
          },
          address: {
            line1: address.line1, line2: address.line2, city: address.city,
            state: address.state, postal_code: address.postal_code,
            lat: address.lat, lng: address.lng,
            delivery_notes: deliveryNotes.trim() || address.delivery_notes,
          },
          contact: {
            name: contact.name.trim(),
            phone: contact.phone.trim(),
            email: contact.email.trim() || null,
          },
          couponCode: couponCode.trim() || null,
          tip: { tipBps, tipCents: customTipCents },
          specialInstructions: instructions.trim() || null,
          scheduledFor,
          paymentMethod,
          idempotencyKey,
          referralCode,
        }),
      });
      const json = await res.json();

      if (!json.ok) {
        setSubmitError(json.error?.message ?? 'Could not place that order.');
        return;
      }
      if (json.data.checkoutUrl) {
        window.location.href = json.data.checkoutUrl;
        return;
      }
      window.location.href = `/order/${json.data.orderNumber}?t=${json.data.trackingToken}`;
    } catch {
      setSubmitError('Network problem — your order was not placed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  const closedBanner = quote?.availability?.closedReason;

  return (
    <main id="main" className="mx-auto max-w-md px-4 pb-40 pt-6 sm:max-w-lg">
      <header>
        <p className="text-sm font-medium uppercase tracking-wide text-brand-700 dark:text-brand-400">
          {settings.businessName}
        </p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight">{settings.itemName}</h1>
        <p className="mt-2 text-stone-600 dark:text-stone-300">{settings.itemBlurb}</p>
        <p className="mt-3 text-2xl font-semibold">
          {formatCents(settings.itemPriceCents)}
          <span className="ml-2 text-base font-normal text-stone-500 dark:text-stone-400">
            each — remove anything you like, the price never changes
          </span>
        </p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={settings.itemImage}
          alt={`${settings.itemName}, our one signature item`}
          width={640}
          height={360}
          className="mt-4 aspect-[16/9] w-full rounded-2xl object-cover"
        />
      </header>

      {cancelledOrder && (
        <p role="status" className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-950 dark:text-amber-100 dark:ring-amber-900">
          Payment was cancelled, so order {cancelledOrder} was not placed. Nothing was charged.
        </p>
      )}

      {closedBanner && (
        <p role="status" className="mt-4 rounded-xl bg-stone-200 p-3 text-sm dark:bg-stone-800">
          {closedBanner}
          {quote?.availability?.nextOpenAt && settings.schedulingEnabled
            ? ' You can order ahead below.'
            : ''}
        </p>
      )}

      {reorder && (
        <p role="status" className="mt-4 rounded-xl bg-stone-200 p-3 text-sm dark:bg-stone-800">
          We have rebuilt your last order, removals and all. Check your address and place it.
        </p>
      )}

      {referralCode && (
        <p role="status" className="mt-4 rounded-xl bg-green-50 p-3 text-sm text-green-900 ring-1 ring-green-200 dark:bg-green-950 dark:text-green-100 dark:ring-green-900">
          A friend sent you — your welcome offer is applied at checkout.
        </p>
      )}

      <div className="mt-6 space-y-4">
        {!address ? (
          <AddressGate
            onResolved={setAddress}
            savedAddresses={account?.addresses ?? []}
          />
        ) : (
          <div
            ref={builderRef}
            tabIndex={-1}
            className="rounded-2xl bg-green-50 p-4 text-sm ring-1 ring-green-200 outline-none dark:bg-green-950 dark:ring-green-900"
          >
            <p className="font-medium text-green-900 dark:text-green-100">
              We deliver to {address.city || 'your address'}
              {address.zoneName ? ` (${address.zoneName})` : ''}.
            </p>
            <p className="mt-0.5 text-green-800 dark:text-green-200">{address.raw}</p>
            {address.etaMinutes && (
              <p className="mt-0.5 text-green-800 dark:text-green-200">
                Usually about {address.etaMinutes} minutes.
              </p>
            )}
            <button
              type="button"
              onClick={() => setAddress(null)}
              className="mt-1 inline-flex min-h-11 items-center text-sm font-medium underline"
            >
              Change address
            </button>
          </div>
        )}

        {address && (
          <>
            <ItemBuilder
              ingredients={ingredients}
              lines={lines}
              itemName={settings.itemName}
              itemPriceCents={settings.itemPriceCents}
              instructionsMax={settings.instructionsMax}
              onChange={setLines}
            />

            <DrinkPicker
              drinks={drinks}
              quantities={drinkQuantities}
              onChange={(drinkId, quantity) =>
                setDrinkQuantities((prev) => ({ ...prev, [drinkId]: Math.max(0, quantity) }))
              }
            />

            {lines.length > 0 && (
              <CheckoutPanel
                settings={settings}
                quote={quote}
                contact={contact}
                onContact={setContact}
                couponCode={couponCode}
                onCouponCode={setCouponCode}
                tipBps={tipBps}
                customTipCents={customTipCents}
                onTip={(bps, cents) => { setTipBps(bps); setCustomTipCents(cents); }}
                instructions={instructions}
                onInstructions={setInstructions}
                scheduledFor={scheduledFor}
                onScheduledFor={setScheduledFor}
                paymentMethod={paymentMethod}
                onPaymentMethod={setPaymentMethod}
                deliveryNotes={deliveryNotes}
                onDeliveryNotes={setDeliveryNotes}
              />
            )}
          </>
        )}
      </div>

      {/* Running total, pinned so it is always one thumb away. */}
      {address && lines.length > 0 && pricing && (
        <div className="fixed inset-x-0 bottom-0 border-t border-stone-200 bg-white/95 p-4 backdrop-blur dark:border-stone-800 dark:bg-stone-900/95">
          <div className="mx-auto max-w-md sm:max-w-lg">
            <dl className="text-sm">
              <div className="flex justify-between">
                <dt>Subtotal</dt>
                <dd className="tabular-nums">{formatCents(pricing.subtotalCents)}</dd>
              </div>
              {pricing.discountCents > 0 && (
                <div className="flex justify-between text-green-700 dark:text-green-300">
                  <dt>Discount{pricing.appliedCouponCode ? ` (${pricing.appliedCouponCode})` : ''}</dt>
                  <dd className="tabular-nums">−{formatCents(pricing.discountCents)}</dd>
                </div>
              )}
              <div className="flex justify-between">
                <dt>Delivery</dt>
                <dd className="tabular-nums">
                  {pricing.freeDeliveryApplied ? 'Free' : formatCents(pricing.deliveryFeeCents)}
                </dd>
              </div>
              {/* Oregon has no sales tax, so the line only appears if a rate is set. */}
              {pricing.taxCents > 0 && (
                <div className="flex justify-between">
                  <dt>Tax</dt>
                  <dd className="tabular-nums">{formatCents(pricing.taxCents)}</dd>
                </div>
              )}
              {pricing.tipCents > 0 && (
                <div className="flex justify-between">
                  <dt>Tip</dt>
                  <dd className="tabular-nums">{formatCents(pricing.tipCents)}</dd>
                </div>
              )}
              <div className="mt-1 flex justify-between border-t border-stone-200 pt-1 text-base font-semibold dark:border-stone-700">
                <dt>Total</dt>
                <dd className="tabular-nums">{formatCents(pricing.totalCents)}</dd>
              </div>
            </dl>

            <div aria-live="polite">
              {blockedReason && (
                <p className="mt-2 text-sm text-amber-800 dark:text-amber-200">
                  {blockedReason}
                </p>
              )}
              {submitError && (
                <p className="mt-2 text-sm text-red-700 dark:text-red-300">{submitError}</p>
              )}
            </div>

            <button
              type="button"
              onClick={submit}
              disabled={!canSubmit}
              className="mt-3 w-full rounded-xl bg-brand-600 px-4 py-4 text-base font-semibold text-white disabled:opacity-50"
            >
              {submitting
                ? 'Placing your order…'
                : paymentMethod === 'cash'
                  ? `Place order — ${formatCents(pricing.totalCents)} on delivery`
                  : `Pay ${formatCents(pricing.totalCents)}`}
            </button>
            <p className="mt-2 text-center text-xs text-stone-500 dark:text-stone-400">
              No account needed. You can save your details after you order.
            </p>
          </div>
        </div>
      )}
    </main>
  );
}
