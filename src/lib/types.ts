export type OrderStatus =
  | 'pending_payment'
  | 'received'
  | 'in_kitchen'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled';

/** Statuses shown on the customer tracker, in order. */
export const CUSTOMER_STATUS_FLOW: OrderStatus[] = [
  'received',
  'in_kitchen',
  'out_for_delivery',
  'delivered',
];

export const STATUS_LABELS: Record<OrderStatus, string> = {
  pending_payment: 'Awaiting payment',
  received: 'Order received',
  in_kitchen: 'In the kitchen',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

/** Legal forward transitions. Anything else is rejected server-side. */
export const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending_payment: ['received', 'cancelled'],
  received: ['in_kitchen', 'cancelled'],
  in_kitchen: ['out_for_delivery', 'cancelled'],
  out_for_delivery: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

/** After this point the food is being made, so the customer can no longer
 *  self-cancel — they are routed to the operator instead. */
export const CUSTOMER_CANCELLABLE: OrderStatus[] = ['pending_payment', 'received'];

export type CouponType = 'free_item' | 'percent_off' | 'dollar_off' | 'free_delivery';

export interface Ingredient {
  id: string;
  name: string;
  description: string | null;
  is_removable: boolean;
  is_allergen: boolean;
  allergen_note: string | null;
  sort_order: number;
}

export interface Drink {
  id: string;
  name: string;
  size: string | null;
  price_cents: number;
  in_stock: boolean;
  sort_order: number;
}

export interface Zone {
  id: string;
  name: string;
  enabled: boolean;
  city_names: string[];
  postal_codes: string[];
  polygon: GeoPolygon | null;
  delivery_fee_cents: number | null;
  min_subtotal_cents: number | null;
  free_delivery_over_cents: number | null;
  eta_minutes: number | null;
  sort_order: number;
}

export interface GeoPolygon {
  type: 'Polygon';
  /** GeoJSON winding: [[[lng, lat], ...]] — outer ring first. */
  coordinates: [number, number][][];
}

export interface AddressInput {
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  postal_code: string;
  lat?: number | null;
  lng?: number | null;
  delivery_notes?: string | null;
}

/** One signature item, customised independently of its siblings. */
export interface SignatureLine {
  /** Client-side key so React can track the line across edits. */
  key: string;
  removedIngredientIds: string[];
  specialInstructions?: string;
}

export interface DrinkLine {
  drinkId: string;
  quantity: number;
}

export interface CartInput {
  signatures: SignatureLine[];
  drinks: DrinkLine[];
}

export interface CouponRecord {
  id: string;
  code: string;
  type: CouponType;
  value: number;
  min_subtotal_cents: number;
  max_uses_total: number | null;
  max_uses_per_customer: number;
  valid_from: string;
  valid_until: string | null;
  first_order_only: boolean;
  auto_apply: boolean;
  stackable: boolean;
  issued_to_customer_id: string | null;
  source: string;
  active: boolean;
  times_used: number;
}
