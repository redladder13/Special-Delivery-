import { afterAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * End-to-end exercise of the order path against a real Postgres.
 *
 * Run with DATABASE_URL pointing at a throwaway database that has had
 * db/migrations applied:
 *   DATABASE_URL=postgresql://... npm test
 * Without it these are skipped, so `npm test` still works on a bare checkout.
 */
const hasDb = Boolean(process.env.DATABASE_URL);
const describeDb = hasDb ? describe : describe.skip;

describeDb('order flow (integration)', () => {
  let sql: typeof import('@/lib/db')['sql'];
  let placeOrder: typeof import('@/lib/checkout')['placeOrder'];
  let CheckoutError: typeof import('@/lib/checkout')['CheckoutError'];
  let transitionOrder: typeof import('@/lib/orders')['transitionOrder'];
  let resolveQuote: typeof import('@/lib/orders')['resolveQuote'];
  let issueCoupon: typeof import('@/lib/coupons')['issueCoupon'];
  let settleDueReferrals: typeof import('@/lib/referrals')['settleDueReferrals'];
  let updateSettings: typeof import('@/lib/settings')['updateSettings'];
  let invalidateSettingsCache: typeof import('@/lib/settings')['invalidateSettingsCache'];

  beforeEach(async () => {
    ({ sql } = await import('@/lib/db'));
    ({ placeOrder, CheckoutError } = await import('@/lib/checkout'));
    ({ transitionOrder, resolveQuote } = await import('@/lib/orders'));
    ({ issueCoupon } = await import('@/lib/coupons'));
    ({ settleDueReferrals } = await import('@/lib/referrals'));
    ({ updateSettings, invalidateSettingsCache } = await import('@/lib/settings'));

    // Clean slate, but keep the seeded menu/zones/settings.
    await sql`truncate orders, customers, coupons, referrals, waitlist, notifications restart identity cascade`;
    // Force the shop open regardless of when the suite runs.
    await sql`update business_hours set is_closed = false, open_time = '00:00', close_time = '23:59'`;
    await updateSettings({ closed_now: false }, 'test');
    invalidateSettingsCache();
  });

  afterAll(async () => {
    if (sql) await sql.end();
  });

  const address = {
    line1: '820 Crater Lake Ave', line2: null, city: 'Medford', state: 'OR',
    postal_code: '97504', lat: 42.3401, lng: -122.8559, delivery_notes: 'Leave at door',
  };

  function request(over: Record<string, unknown> = {}) {
    return {
      cart: {
        signatures: [
          { key: 'a', removedIngredientIds: [], specialInstructions: undefined },
          { key: 'b', removedIngredientIds: [], specialInstructions: undefined },
          { key: 'c', removedIngredientIds: [], specialInstructions: undefined },
        ],
        drinks: [],
      },
      address,
      contact: { name: 'Sam Rivera', phone: '+15415550134', email: 'sam@example.com' },
      couponCode: null,
      tip: { tipBps: null, tipCents: null },
      specialInstructions: null,
      scheduledFor: null,
      paymentMethod: 'card' as const,
      idempotencyKey: crypto.randomUUID(),
      deviceFingerprint: null,
      referralCode: null,
      ...over,
    };
  }

  const ctx = { customer: null, origin: 'http://localhost:3000', ip: '203.0.113.9' };

  it('serves the signature build the operator specified', async () => {
    const rows = await sql<{ name: string; is_removable: boolean }[]>`
      select name, is_removable from ingredients where active order by sort_order
    `;
    expect(rows.map((r) => r.name)).toEqual([
      '8" flour tortilla',
      'BBQ sauce',
      'Mozzarella cheese',
      'Medium cheddar cheese',
      'Shredded chicken',
      'Bacon',
      'Pineapple',
      'Red onion',
    ]);
    // Only the tortilla is fixed; everything else can come off.
    expect(rows.filter((r) => !r.is_removable).map((r) => r.name)).toEqual(['8" flour tortilla']);
  });

  it('serves the drink lineup and prices the operator specified', async () => {
    const rows = await sql<{ name: string; price_cents: number }[]>`
      select name, price_cents from drinks where active order by sort_order
    `;
    expect(rows.map((r) => r.name)).toEqual([
      'Coke', 'Mountain Dew', 'Dr Pepper', 'Sprite', 'Water',
    ]);
    // Sodas $2.00, water $1.50.
    expect(rows.map((r) => r.price_cents)).toEqual([200,200,200,200,150]);
  });

  it('adds drinks to the total at their seeded price', async () => {
    const [coke] = await sql<{ id: string }[]>`select id from drinks where name = 'Coke'`;
    const result = await placeOrder(
      request({
        cart: {
          signatures: [
            { key: 'a', removedIngredientIds: [] },
            { key: 'b', removedIngredientIds: [] },
            { key: 'c', removedIngredientIds: [] },
          ],
          drinks: [{ drinkId: coke.id, quantity: 2 }],
        },
      }) as never,
      ctx,
    );
    // 3 x $5.00 + 2 x $2.00 + $5.00 delivery.
    expect(result.totalCents).toBe(1500 + 400 + 500);
  });

  it('places an order, snapshots the address, and prices it server-side', async () => {
    const result = await placeOrder(request() as never, ctx);
    expect(result.orderNumber).toMatch(/^RV-[A-Z0-9]{5}$/);
    // 3 x $5.00 + $5.00 delivery, no tax in Oregon.
    expect(result.totalCents).toBe(2000);

    const [order] = await sql`select * from orders where id = ${result.orderId}`;
    expect(order.address_line1).toBe('820 Crater Lake Ave');
    expect(order.zone_name).toBe('Medford');
    expect(order.tax_cents).toBe(0);
    expect(order.subtotal_cents).toBe(1500);

    const items = await sql`select * from order_items where order_id = ${result.orderId}`;
    expect(items).toHaveLength(3);
  });

  it('records each removal against its own line item', async () => {
    const [pineapple] = await sql`select id, name from ingredients where name = 'Pineapple'`;
    const [sauce] = await sql`select id, name from ingredients where name = 'BBQ sauce'`;

    const result = await placeOrder(
      request({
        cart: {
          signatures: [
            { key: 'a', removedIngredientIds: [pineapple.id] },
            { key: 'b', removedIngredientIds: [pineapple.id, sauce.id] },
            { key: 'c', removedIngredientIds: [] },
          ],
          drinks: [],
        },
      }) as never,
      ctx,
    );

    const rows = await sql`
      select i.position, r.ingredient_name_snapshot
        from order_items i
        left join order_item_removals r on r.order_item_id = i.id
       where i.order_id = ${result.orderId}
       order by i.position, r.ingredient_name_snapshot
    `;
    expect(rows.filter((r) => r.position === 0).map((r) => r.ingredient_name_snapshot))
      .toEqual(['Pineapple']);
    expect(rows.filter((r) => r.position === 1).map((r) => r.ingredient_name_snapshot))
      .toEqual(['BBQ sauce', 'Pineapple']);
    expect(rows.filter((r) => r.position === 2).map((r) => r.ingredient_name_snapshot))
      .toEqual([null]);
  });

  it('refuses to remove the base, whatever the client sends', async () => {
    const [base] = await sql`select id from ingredients where is_removable = false and active`;
    const result = await placeOrder(
      request({
        cart: { signatures: [{ key: 'a', removedIngredientIds: [base.id] },
                             { key: 'b', removedIngredientIds: [] },
                             { key: 'c', removedIngredientIds: [] }], drinks: [] },
      }) as never,
      ctx,
    );
    const removals = await sql`
      select 1 from order_item_removals r
        join order_items i on i.id = r.order_item_id
       where i.order_id = ${result.orderId}
    `;
    expect(removals).toHaveLength(0);
  });

  it('is idempotent: the same key never creates a second order', async () => {
    const payload = request();
    const first = await placeOrder(payload as never, ctx);
    const second = await placeOrder(payload as never, ctx);

    expect(second.reused).toBe(true);
    expect(second.orderId).toBe(first.orderId);

    const [{ count }] = await sql`select count(*)::int as count from orders`;
    expect(count).toBe(1);
  });

  it('collapses two simultaneous submits of the same key into one order', async () => {
    const payload = request();
    await Promise.all([
      placeOrder(payload as never, ctx),
      placeOrder(payload as never, ctx),
    ]);
    const [{ count }] = await sql`select count(*)::int as count from orders`;
    expect(count).toBe(1);
  });

  it('accepts a single item, because there is no order minimum', async () => {
    const result = await placeOrder(
      request({ cart: { signatures: [{ key: 'a', removedIngredientIds: [] }], drinks: [] } }) as never,
      ctx,
    );
    // $5.00 item + $5.00 delivery.
    expect(result.totalCents).toBe(1000);
  });

  it('still blocks below a minimum when the operator sets one', async () => {
    await updateSettings({ min_subtotal_cents: 1500 }, 'test');
    invalidateSettingsCache();
    try {
      await expect(
        placeOrder(request({ cart: { signatures: [{ key: 'a', removedIngredientIds: [] }], drinks: [] } }) as never, ctx),
      ).rejects.toThrow(/Orders start at/);
    } finally {
      await updateSettings({ min_subtotal_cents: 0 }, 'test');
      invalidateSettingsCache();
    }
  });

  it('blocks an address outside the delivery zone', async () => {
    await expect(
      placeOrder(
        request({ address: { ...address, city: 'Portland', postal_code: '97201', lat: 45.52, lng: -122.68 } }) as never,
        ctx,
      ),
    ).rejects.toThrow(/outside our delivery area/);
  });

  it('honours a disabled zone without a deploy', async () => {
    await sql`update zones set enabled = false where name = 'Medford'`;
    try {
      await expect(placeOrder(request() as never, ctx)).rejects.toThrow(/outside our delivery area/);
    } finally {
      await sql`update zones set enabled = true where name = 'Medford'`;
    }
  });

  it('applies a coupon and logs the redemption against the order', async () => {
    const coupon = await issueCoupon({ type: 'free_item', value: 1, source: 'promo' });
    const result = await placeOrder(request({ couponCode: coupon.code }) as never, ctx);

    expect(result.totalCents).toBe(2000 - 500);
    const [redemption] = await sql`
      select * from coupon_redemptions where order_id = ${result.orderId}
    `;
    expect(redemption.amount_cents).toBe(500);
    const [after] = await sql`select times_used from coupons where id = ${coupon.id}`;
    expect(after.times_used).toBe(1);
  });

  it('rejects a coupon that has already been fully redeemed', async () => {
    const coupon = await issueCoupon({ type: 'dollar_off', value: 200, maxUsesTotal: 1, source: 'promo' });
    await placeOrder(request({ couponCode: coupon.code }) as never, ctx);

    // A spent code must not silently discount the next order.
    const second = await placeOrder(
      request({ couponCode: coupon.code, contact: { name: 'B', phone: '+15415550999', email: 'b@example.com' } }) as never,
      ctx,
    );
    expect(second.totalCents).toBe(2000);
  });

  it('walks the status flow and logs every transition with its actor', async () => {
    const result = await placeOrder(request({ paymentMethod: 'card' }) as never, ctx);
    await transitionOrder({ orderId: result.orderId, to: 'received', actorType: 'system' });
    await transitionOrder({ orderId: result.orderId, to: 'in_kitchen', actorType: 'operator', actorId: 'op@example.com' });
    await transitionOrder({ orderId: result.orderId, to: 'out_for_delivery', actorType: 'operator' });
    await transitionOrder({ orderId: result.orderId, to: 'delivered', actorType: 'driver' });

    const events = await sql`
      select to_status, actor_type from order_status_events
       where order_id = ${result.orderId} order by created_at
    `;
    // With Stripe unconfigured the order is accepted on creation, so the
    // explicit transition to 'received' above is an idempotent no-op.
    expect(events.map((e) => e.to_status)).toEqual([
      'pending_payment', 'received', 'in_kitchen', 'out_for_delivery', 'delivered',
    ]);
    expect(events.at(-1)!.actor_type).toBe('driver');

    const [order] = await sql`select status, delivered_at from orders where id = ${result.orderId}`;
    expect(order.status).toBe('delivered');
    expect(order.delivered_at).not.toBeNull();
  });

  it('rejects an illegal status jump', async () => {
    const result = await placeOrder(request() as never, ctx);
    await expect(
      transitionOrder({ orderId: result.orderId, to: 'delivered', actorType: 'operator' }),
    ).rejects.toThrow(/Cannot move an order/);
  });

  it('counts an open order against its pacing slot', async () => {
    await updateSettings({ max_orders_per_slot: 1 }, 'test');
    invalidateSettingsCache();
    try {
      await placeOrder(request() as never, ctx);
      const quote = await resolveQuote({ cart: { signatures: [], drinks: [] } });
      expect(quote.availability.slotFull).toBe(true);
      expect(quote.availability.acceptingNow).toBe(false);
    } finally {
      await updateSettings({ max_orders_per_slot: 12 }, 'test');
      invalidateSettingsCache();
    }
  });

  it('stops taking orders when the operator hits the kill switch', async () => {
    await updateSettings({ closed_now: true }, 'test');
    invalidateSettingsCache();
    try {
      await expect(placeOrder(request() as never, ctx)).rejects.toThrow(CheckoutError);
    } finally {
      await updateSettings({ closed_now: false }, 'test');
      invalidateSettingsCache();
    }
  });

  describe('referrals', () => {
    async function makeReferrer() {
      const [row] = await sql`
        insert into customers (email, phone, name, referral_code)
        values ('ref@example.com', '+15415550001', 'Referrer', 'ABC1234')
        returning id, referral_code
      `;
      return row;
    }

    it('pays the referrer only after delivery clears the refund window', async () => {
      const referrer = await makeReferrer();
      const order = await placeOrder(request({ referralCode: referrer.referral_code }) as never, ctx);

      const [pending] = await sql`select status from referrals`;
      expect(pending.status).toBe('pending');

      // Delivered, but still inside the refund window: nothing is paid yet.
      await transitionOrder({ orderId: order.orderId, to: 'received', actorType: 'system' });
      await transitionOrder({ orderId: order.orderId, to: 'in_kitchen', actorType: 'operator' });
      await transitionOrder({ orderId: order.orderId, to: 'out_for_delivery', actorType: 'operator' });
      await transitionOrder({ orderId: order.orderId, to: 'delivered', actorType: 'driver' });
      await sql`update orders set payment_status = 'paid' where id = ${order.orderId}`;

      expect((await settleDueReferrals()).rewarded).toBe(0);

      // Once the window has passed, the reward coupon is issued.
      await sql`update orders set delivered_at = now() - interval '48 hours' where id = ${order.orderId}`;
      expect((await settleDueReferrals()).rewarded).toBe(1);

      const [settled] = await sql`select status, reward_coupon_id from referrals`;
      expect(settled.status).toBe('rewarded');
      const [coupon] = await sql`select * from coupons where id = ${settled.reward_coupon_id}`;
      expect(coupon.issued_to_customer_id).toBe(referrer.id);
      expect(coupon.source).toBe('referral_reward');
      expect(coupon.valid_until).not.toBeNull();
    });

    it('never pays twice for the same referral', async () => {
      const referrer = await makeReferrer();
      const order = await placeOrder(request({ referralCode: referrer.referral_code }) as never, ctx);
      await sql`
        update orders set status = 'delivered', payment_status = 'paid',
                          delivered_at = now() - interval '48 hours'
         where id = ${order.orderId}
      `;
      expect((await settleDueReferrals()).rewarded).toBe(1);
      expect((await settleDueReferrals()).rewarded).toBe(0);
    });

    it('gives the referred customer their welcome offer on the first order', async () => {
      const referrer = await makeReferrer();
      const result = await placeOrder(
        request({ referralCode: referrer.referral_code }) as never,
        ctx,
      );

      // Default welcome offer is one free item: $18.99 becomes $13.99.
      expect(result.totalCents).toBe(2000 - 500);

      // It is materialised as a real coupon and redeemed, not a phantom discount.
      const [order] = await sql`select coupon_id, coupon_code, discount_cents from orders`;
      expect(order.discount_cents).toBe(500);
      expect(order.coupon_id).not.toBeNull();

      const [coupon] = await sql`select * from coupons where id = ${order.coupon_id}`;
      expect(coupon.source).toBe('referral_signup');
      expect(coupon.issued_to_customer_id).toBe(
        (await sql`select customer_id from orders`)[0].customer_id,
      );

      const [redemption] = await sql`select * from coupon_redemptions`;
      expect(redemption.amount_cents).toBe(500);
    });

    it('does not give the welcome offer to a returning customer', async () => {
      const referrer = await makeReferrer();
      await placeOrder(request() as never, ctx);
      const second = await placeOrder(
        request({ referralCode: referrer.referral_code, idempotencyKey: crypto.randomUUID() }) as never,
        ctx,
      );
      expect(second.totalCents).toBe(2000);
    });

    it('does not let a customer use their own code for the welcome offer', async () => {
      const first = await placeOrder(request() as never, ctx);
      const [customer] = await sql`
        select c.referral_code from customers c
          join orders o on o.customer_id = c.id where o.id = ${first.orderId}
      `;
      const second = await placeOrder(
        request({
          referralCode: customer.referral_code,
          idempotencyKey: crypto.randomUUID(),
        }) as never,
        ctx,
      );
      expect(second.totalCents).toBe(2000);
    });

    it('prefers a typed coupon code over the referral welcome offer', async () => {
      const referrer = await makeReferrer();
      const coupon = await issueCoupon({ type: 'dollar_off', value: 300, source: 'promo' });
      const result = await placeOrder(
        request({ referralCode: referrer.referral_code, couponCode: coupon.code }) as never,
        ctx,
      );
      expect(result.totalCents).toBe(2000 - 300);
    });

    it('refuses a self-referral', async () => {
      const first = await placeOrder(request() as never, ctx);
      const [customer] = await sql`
        select c.referral_code from customers c
          join orders o on o.customer_id = c.id where o.id = ${first.orderId}
      `;
      await placeOrder(
        request({ referralCode: customer.referral_code }) as never,
        ctx,
      );
      expect(await sql`select 1 from referrals`).toHaveLength(0);
    });

    it('refuses a referral from someone who has ordered before', async () => {
      const referrer = await makeReferrer();
      await placeOrder(request() as never, ctx);
      // Same person, second order, now carrying a friend's code.
      await placeOrder(
        request({ referralCode: referrer.referral_code, idempotencyKey: crypto.randomUUID() }) as never,
        ctx,
      );
      expect(await sql`select 1 from referrals`).toHaveLength(0);
    });

    it('refuses a referral that recycles a known phone number under a new email', async () => {
      const referrer = await makeReferrer();
      await placeOrder(request() as never, ctx);
      // A fresh free-mail address, but the same phone as an existing customer.
      await placeOrder(
        request({
          referralCode: referrer.referral_code,
          contact: { name: 'Sam R', phone: '+15415550134', email: 'sam+alt@example.com' },
          address: { ...address, line1: '11 Elsewhere Rd' },
        }) as never,
        ctx,
      );
      expect(await sql`select 1 from referrals`).toHaveLength(0);
    });

    it('refuses a referral that recycles a delivery address', async () => {
      const referrer = await makeReferrer();
      await placeOrder(request() as never, ctx);
      await placeOrder(
        request({
          referralCode: referrer.referral_code,
          contact: { name: 'Housemate', phone: '+15415558888', email: 'house@example.com' },
        }) as never,
        ctx,
      );
      expect(await sql`select 1 from referrals`).toHaveLength(0);
    });

    it('flags a shared device for review rather than blocking it', async () => {
      const referrer = await makeReferrer();
      // The referrer has ordered from this device before.
      await sql`
        insert into orders (
          order_number, customer_id, contact_phone, address_line1, address_city,
          address_postal, idempotency_key, device_fingerprint, status
        ) values ('RV-SEED1', ${referrer.id}, '+15415550001', '1 A St', 'Medford',
                  '97501', ${crypto.randomUUID()}, 'device-xyz', 'delivered')
      `;
      await placeOrder(
        request({
          referralCode: referrer.referral_code,
          deviceFingerprint: 'device-xyz',
          contact: { name: 'New', phone: '+15415557777', email: 'new@example.com' },
          address: { ...address, line1: '99 Different St' },
        }) as never,
        ctx,
      );

      // The referral still stands — it is queued for a human, not rejected.
      const [referral] = await sql`select status from referrals`;
      expect(referral.status).toBe('pending');
      const flagged = await sql`select id from customers where flagged_for_review = true`;
      expect(flagged.length).toBe(2);
    });

    it('caps how many rewards one account can earn per day', async () => {
      const referrer = await makeReferrer();
      await updateSettings({ referral_rewards_per_day: 1 }, 'test');
      invalidateSettingsCache();
      try {
        for (const [i, phone] of [['1', '+15415551111'], ['2', '+15415552222']]) {
          const order = await placeOrder(
            request({
              referralCode: referrer.referral_code,
              contact: { name: `Friend ${i}`, phone, email: `f${i}@example.com` },
              address: { ...address, line1: `${i}00 Elm St` },
            }) as never,
            ctx,
          );
          await sql`
            update orders set status = 'delivered', payment_status = 'paid',
                              delivered_at = now() - interval '48 hours'
             where id = ${order.orderId}
          `;
        }

        const result = await settleDueReferrals();
        expect(result.rewarded).toBe(1);
        expect(result.skipped).toHaveLength(1);

        // The skipped one is held as "qualified", not lost.
        const [held] = await sql`select status from referrals where status = 'qualified'`;
        expect(held.status).toBe('qualified');
      } finally {
        await updateSettings({ referral_rewards_per_day: 5 }, 'test');
        invalidateSettingsCache();
      }
    });
  });
});
