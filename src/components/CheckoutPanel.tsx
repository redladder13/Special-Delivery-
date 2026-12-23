'use client';

import { useState } from 'react';
import { formatCents } from '@/lib/money';
import type { QuoteResponse, StorefrontSettings } from './types';

export interface ContactDetails {
  name: string;
  phone: string;
  email: string;
}

/**
 * Contact, tip, coupon, scheduling and payment method.
 *
 * Guest checkout is the default path — an account is offered *after* the order
 * is placed, never as a gate in front of it. The phone number is required
 * either way, because the driver needs one.
 */
export default function CheckoutPanel({
  settings,
  quote,
  contact,
  onContact,
  couponCode,
  onCouponCode,
  tipBps,
  customTipCents,
  onTip,
  instructions,
  onInstructions,
  scheduledFor,
  onScheduledFor,
  paymentMethod,
  onPaymentMethod,
  deliveryNotes,
  onDeliveryNotes,
}: {
  settings: StorefrontSettings;
  quote: QuoteResponse | null;
  contact: ContactDetails;
  onContact: (contact: ContactDetails) => void;
  couponCode: string;
  onCouponCode: (value: string) => void;
  tipBps: number | null;
  customTipCents: number | null;
  onTip: (tipBps: number | null, customTipCents: number | null) => void;
  instructions: string;
  onInstructions: (value: string) => void;
  scheduledFor: string | null;
  onScheduledFor: (value: string | null) => void;
  paymentMethod: 'card' | 'cash';
  onPaymentMethod: (value: 'card' | 'cash') => void;
  deliveryNotes: string;
  onDeliveryNotes: (value: string) => void;
}) {
  const [customTipText, setCustomTipText] = useState('');
  const availability = quote?.availability;
  const mustSchedule = availability ? !availability.acceptingNow : false;

  return (
    <section aria-labelledby="checkout-heading" className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-800">
      <h2 id="checkout-heading" className="text-lg font-semibold">
        Almost there
      </h2>

      <div className="mt-4 grid gap-3">
        <div>
          <label htmlFor="contact-name" className="block text-sm font-medium">
            Name
          </label>
          <input
            id="contact-name" type="text" autoComplete="name" required
            value={contact.name}
            onChange={(e) => onContact({ ...contact, name: e.target.value })}
            className="mt-1 w-full rounded-xl border border-stone-300 px-4 py-3 text-base dark:border-stone-700 dark:bg-stone-950"
          />
        </div>

        <div>
          <label htmlFor="contact-phone" className="block text-sm font-medium">
            Mobile number
          </label>
          <input
            id="contact-phone" type="tel" autoComplete="tel" inputMode="tel" required
            placeholder="(541) 555-0134"
            value={contact.phone}
            onChange={(e) => onContact({ ...contact, phone: e.target.value })}
            aria-describedby="phone-help"
            className="mt-1 w-full rounded-xl border border-stone-300 px-4 py-3 text-base dark:border-stone-700 dark:bg-stone-950"
          />
          <p id="phone-help" className="mt-1 text-xs text-stone-500 dark:text-stone-400">
            Required — the driver may need to reach you, and we text order updates.
          </p>
        </div>

        <div>
          <label htmlFor="contact-email" className="block text-sm font-medium">
            Email <span className="font-normal text-stone-500">(for the receipt)</span>
          </label>
          <input
            id="contact-email" type="email" autoComplete="email"
            value={contact.email}
            onChange={(e) => onContact({ ...contact, email: e.target.value })}
            className="mt-1 w-full rounded-xl border border-stone-300 px-4 py-3 text-base dark:border-stone-700 dark:bg-stone-950"
          />
        </div>

        <div>
          <label htmlFor="delivery-notes" className="block text-sm font-medium">
            Delivery notes <span className="font-normal text-stone-500">(optional)</span>
          </label>
          <input
            id="delivery-notes" type="text" maxLength={200}
            placeholder="Gate code 1234, leave at door"
            value={deliveryNotes}
            onChange={(e) => onDeliveryNotes(e.target.value)}
            className="mt-1 w-full rounded-xl border border-stone-300 px-4 py-3 text-base dark:border-stone-700 dark:bg-stone-950"
          />
        </div>

        <div>
          <label htmlFor="order-instructions" className="block text-sm font-medium">
            Anything else? <span className="font-normal text-stone-500">(allergies too)</span>
          </label>
          <textarea
            id="order-instructions" rows={2} maxLength={settings.instructionsMax}
            value={instructions}
            onChange={(e) => onInstructions(e.target.value)}
            aria-describedby="instructions-help"
            className="mt-1 w-full rounded-xl border border-stone-300 px-4 py-3 text-base dark:border-stone-700 dark:bg-stone-950"
          />
          <p id="instructions-help" className="mt-1 text-xs text-stone-500 dark:text-stone-400">
            {instructions.length} of {settings.instructionsMax} characters. Tell us about any
            allergy here and the kitchen sees it on the ticket.
          </p>
        </div>
      </div>

      {/* Scheduling ------------------------------------------------------- */}
      {availability && (availability.schedulingEnabled || mustSchedule) && (
        <div className="mt-5">
          <h3 className="text-sm font-medium">When would you like it?</h3>
          {mustSchedule && availability.closedReason && (
            <p className="mt-1 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-950 dark:text-amber-100 dark:ring-amber-900">
              {availability.closedReason} You can still order ahead for the next open window.
            </p>
          )}
          <div className="mt-2">
            <label htmlFor="schedule-slot" className="sr-only">
              Delivery time
            </label>
            <select
              id="schedule-slot"
              value={scheduledFor ?? ''}
              onChange={(e) => onScheduledFor(e.target.value || null)}
              className="w-full rounded-xl border border-stone-300 px-4 py-3 text-base dark:border-stone-700 dark:bg-stone-950"
            >
              {!mustSchedule && <option value="">As soon as possible</option>}
              {mustSchedule && <option value="">Choose a time…</option>}
              {availability.slots.map((slot) => (
                <option key={slot.startsAt} value={slot.startsAt} disabled={slot.full}>
                  {slot.label}
                  {slot.full ? ' — full' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* Coupon ----------------------------------------------------------- */}
      <div className="mt-5">
        <label htmlFor="coupon-code" className="block text-sm font-medium">
          Promo or referral code
        </label>
        <input
          id="coupon-code" type="text" autoCapitalize="characters" autoComplete="off"
          value={couponCode}
          onChange={(e) => onCouponCode(e.target.value.toUpperCase())}
          aria-describedby="coupon-status"
          className="mt-1 w-full rounded-xl border border-stone-300 px-4 py-3 text-base uppercase dark:border-stone-700 dark:bg-stone-950"
        />
        <p id="coupon-status" aria-live="polite" className="mt-1 text-sm">
          {quote?.couponError ? (
            <span className="text-red-700 dark:text-red-300">{quote.couponError}</span>
          ) : quote?.pricing?.appliedCouponCode ? (
            <span className="text-green-700 dark:text-green-300">
              {quote.pricing.appliedCouponCode} applied — {formatCents(quote.pricing.discountCents)} off
            </span>
          ) : null}
        </p>
      </div>

      {/* Tip -------------------------------------------------------------- */}
      {settings.tipsEnabled && (
        <fieldset className="mt-5">
          <legend className="text-sm font-medium">Tip your driver</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {settings.tipPresetsBps.map((bps) => (
              <button
                key={bps}
                type="button"
                aria-pressed={tipBps === bps && customTipCents === null}
                onClick={() => { onTip(bps, null); setCustomTipText(''); }}
                className={`min-h-11 rounded-xl px-4 py-2 text-sm font-semibold ring-1 ${
                  tipBps === bps && customTipCents === null
                    ? 'bg-brand-600 text-white ring-brand-600'
                    : 'ring-stone-300 dark:ring-stone-700'
                }`}
              >
                {bps / 100}%
              </button>
            ))}
            <button
              type="button"
              aria-pressed={tipBps === null && customTipCents === 0}
              onClick={() => { onTip(null, 0); setCustomTipText(''); }}
              className={`min-h-11 rounded-xl px-4 py-2 text-sm font-semibold ring-1 ${
                tipBps === null && customTipCents === 0
                  ? 'bg-brand-600 text-white ring-brand-600'
                  : 'ring-stone-300 dark:ring-stone-700'
              }`}
            >
              No tip
            </button>
          </div>
          <div className="mt-2">
            <label htmlFor="custom-tip" className="block text-xs text-stone-500 dark:text-stone-400">
              Or enter your own amount
            </label>
            <input
              id="custom-tip" type="text" inputMode="decimal" placeholder="$0.00"
              value={customTipText}
              onChange={(e) => {
                setCustomTipText(e.target.value);
                const cents = Math.round(Number(e.target.value.replace(/[^0-9.]/g, '')) * 100);
                onTip(null, Number.isFinite(cents) && cents >= 0 ? cents : 0);
              }}
              className="mt-1 w-32 rounded-xl border border-stone-300 px-3 py-2 text-base dark:border-stone-700 dark:bg-stone-950"
            />
          </div>
        </fieldset>
      )}

      {/* Payment method --------------------------------------------------- */}
      {settings.cashEnabled && (
        <fieldset className="mt-5">
          <legend className="text-sm font-medium">How would you like to pay?</legend>
          <div className="mt-2 space-y-2">
            {(['card', 'cash'] as const).map((method) => (
              <label
                key={method}
                htmlFor={`pay-${method}`}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-stone-200 px-4 py-3 dark:border-stone-700"
              >
                <input
                  id={`pay-${method}`} type="radio" name="payment-method" value={method}
                  checked={paymentMethod === method}
                  onChange={() => onPaymentMethod(method)}
                  className="h-5 w-5 text-brand-600"
                />
                <span>{method === 'card' ? 'Card, Apple Pay or Google Pay' : 'Cash on delivery'}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </section>
  );
}
