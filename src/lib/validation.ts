import { z } from 'zod';

/** One shared set of schemas for the quote endpoint, checkout, and admin. */

export const addressSchema = z.object({
  line1: z.string().trim().min(3, 'Enter a street address.').max(200),
  line2: z.string().trim().max(100).optional().nullable(),
  city: z.string().trim().min(1, 'Enter a city.').max(100),
  state: z.string().trim().length(2).default('OR'),
  postal_code: z.string().trim().regex(/^\d{5}(-\d{4})?$/, 'Enter a 5-digit ZIP code.'),
  lat: z.number().finite().optional().nullable(),
  lng: z.number().finite().optional().nullable(),
  delivery_notes: z.string().trim().max(200).optional().nullable(),
});

export const signatureLineSchema = z.object({
  key: z.string().min(1).max(64),
  removedIngredientIds: z.array(z.string().uuid()).max(50).default([]),
  specialInstructions: z.string().trim().max(200).optional(),
});

export const drinkLineSchema = z.object({
  drinkId: z.string().uuid(),
  quantity: z.number().int().min(1).max(20),
});

export const cartSchema = z.object({
  signatures: z.array(signatureLineSchema).max(20),
  drinks: z.array(drinkLineSchema).max(20),
});

export const tipSchema = z.object({
  tipBps: z.number().int().min(0).max(10_000).optional().nullable(),
  tipCents: z.number().int().min(0).max(100_000).optional().nullable(),
});

export const quoteRequestSchema = z.object({
  cart: cartSchema,
  address: addressSchema.partial({ line1: true }).optional(),
  couponCode: z.string().trim().max(40).optional().nullable(),
  referralCode: z.string().trim().max(40).optional().nullable(),
  tip: tipSchema.optional(),
  scheduledFor: z.string().datetime().optional().nullable(),
});

/** North-American phone numbers, normalised to E.164 for Twilio. */
export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  if (raw.trim().startsWith('+') && digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  return null;
}

export const phoneSchema = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const normalized = normalizePhone(value);
    if (!normalized) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a valid phone number.' });
      return z.NEVER;
    }
    return normalized;
  });

export const checkoutRequestSchema = z.object({
  cart: cartSchema,
  address: addressSchema,
  contact: z.object({
    name: z.string().trim().min(1, 'Enter a name.').max(100),
    // Drivers need a number on every order, account or not.
    phone: phoneSchema,
    email: z.string().trim().email('Enter a valid email.').max(200).optional().nullable(),
  }),
  couponCode: z.string().trim().max(40).optional().nullable(),
  tip: tipSchema.optional(),
  specialInstructions: z.string().trim().max(200).optional().nullable(),
  scheduledFor: z.string().datetime().optional().nullable(),
  paymentMethod: z.enum(['card', 'cash']).default('card'),
  /** Client-generated per checkout attempt; makes a double tap idempotent. */
  idempotencyKey: z.string().uuid(),
  deviceFingerprint: z.string().max(128).optional().nullable(),
  referralCode: z.string().trim().max(40).optional().nullable(),
  saveAccount: z.boolean().optional(),
});

export const waitlistSchema = z.object({
  email: z.string().trim().email('Enter a valid email.').max(200),
  raw_address: z.string().trim().max(300).optional().nullable(),
  city: z.string().trim().max(100).optional().nullable(),
  postal_code: z.string().trim().max(10).optional().nullable(),
  lat: z.number().finite().optional().nullable(),
  lng: z.number().finite().optional().nullable(),
});

export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;
export type QuoteRequest = z.infer<typeof quoteRequestSchema>;
