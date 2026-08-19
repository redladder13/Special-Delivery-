'use server';

import { revalidatePath } from 'next/cache';
import { sql } from '@/lib/db';
import { getCurrentCustomer } from '@/lib/auth';
import { normalizePhone } from '@/lib/validation';

async function requireCustomer() {
  const customer = await getCurrentCustomer();
  if (!customer) throw new Error('Sign in required.');
  return customer;
}

export async function saveProfile(form: FormData) {
  const customer = await requireCustomer();
  const name = String(form.get('name') ?? '').trim() || null;
  const phoneRaw = String(form.get('phone') ?? '').trim();
  const phone = phoneRaw ? normalizePhone(phoneRaw) : null;

  await sql`
    update customers
       set name = ${name},
           phone = coalesce(${phone}, phone),
           sms_opt_out = ${form.get('sms_opt_out') === 'on'},
           email_opt_out = ${form.get('email_opt_out') === 'on'},
           updated_at = now()
     where id = ${customer.id}
  `;
  revalidatePath('/account');
}

export async function addAddress(form: FormData) {
  const customer = await requireCustomer();
  const line1 = String(form.get('line1') ?? '').trim();
  const city = String(form.get('city') ?? '').trim();
  const postal = String(form.get('postal_code') ?? '').trim();
  if (!line1 || !city || !postal) return;

  const makeDefault = form.get('is_default') === 'on';

  await sql.begin(async (tx) => {
    if (makeDefault) {
      await tx`update addresses set is_default = false where customer_id = ${customer.id}`;
    }
    await tx`
      insert into addresses (customer_id, nickname, line1, line2, city, state, postal_code,
                             delivery_notes, is_default)
      values (${customer.id}, ${String(form.get('nickname') ?? '').trim() || null},
              ${line1}, ${String(form.get('line2') ?? '').trim() || null}, ${city},
              ${String(form.get('state') ?? 'OR').trim().toUpperCase().slice(0, 2)}, ${postal},
              ${String(form.get('delivery_notes') ?? '').trim() || null}, ${makeDefault})
    `;
  });
  revalidatePath('/account');
}

export async function deleteAddress(id: string) {
  const customer = await requireCustomer();
  // Scoped by customer_id so an id from another account cannot be deleted.
  await sql`delete from addresses where id = ${id} and customer_id = ${customer.id}`;
  revalidatePath('/account');
}

export async function forgetCard(id: string) {
  const customer = await requireCustomer();
  const [card] = await sql<{ stripe_payment_method_id: string }[]>`
    delete from saved_cards where id = ${id} and customer_id = ${customer.id}
    returning stripe_payment_method_id
  `;
  if (!card) return;

  // Detach at Stripe too, otherwise the card keeps appearing at checkout.
  try {
    const { stripe, stripeConfigured } = await import('@/lib/stripe');
    if (stripeConfigured()) await stripe().paymentMethods.detach(card.stripe_payment_method_id);
  } catch (err) {
    console.error('[account] could not detach payment method:', err);
  }
  revalidatePath('/account');
}
