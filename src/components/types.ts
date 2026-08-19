export interface ValidatedAddress {
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  postal_code: string;
  lat: number | null;
  lng: number | null;
  delivery_notes: string | null;
  zoneName: string | null;
  etaMinutes: number | null;
  /** True when the address was matched without geocoded coordinates. */
  degraded: boolean;
  raw: string;
}

export interface QuoteResponse {
  pricing: {
    subtotalCents: number;
    discountCents: number;
    deliveryFeeCents: number;
    taxCents: number;
    taxRateBps: number;
    tipCents: number;
    totalCents: number;
    belowMinimum: boolean;
    minSubtotalCents: number;
    amountToMinimumCents: number;
    appliedCouponCode: string | null;
    couponRejectedReason: string | null;
    freeDeliveryApplied: boolean;
  };
  zone: {
    deliverable: boolean;
    zoneName: string | null;
    etaMinutes: number;
  } | null;
  availability: {
    acceptingNow: boolean;
    closedReason: string | null;
    isOpen: boolean;
    killSwitch: boolean;
    slotFull: boolean;
    nextOpenAt: string | null;
    schedulingEnabled: boolean;
    slots: { startsAt: string; slotKey: string; label: string; full: boolean }[];
  };
  couponError: string | null;
  eta: { readyAt: string; windowStart: string; windowEnd: string } | null;
  unavailableDrinkIds: string[];
}

export interface StorefrontSettings {
  businessName: string;
  itemName: string;
  itemBlurb: string;
  itemPriceCents: number;
  itemImage: string;
  tipsEnabled: boolean;
  tipPresetsBps: number[];
  cashEnabled: boolean;
  instructionsMax: number;
  schedulingEnabled: boolean;
  timezone: string;
}
