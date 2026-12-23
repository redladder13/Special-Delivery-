import 'server-only';
import { sql } from '../db';
import { getSettings } from '../settings';
import { render, type TemplateContext, type TemplateName } from './templates';

/**
 * Order notifications.
 *
 * Two rules drive the design:
 *   * SMS matters more than email for food delivery, so SMS is attempted first.
 *   * A failed SMS falls back to email rather than leaving the customer with no
 *     word at all. Every attempt — sent, failed or skipped — is logged.
 * Opt-outs are honoured per channel and are never overridden by a "transactional
 * message" exception.
 */

export interface NotifyTarget {
  orderId: string;
  phone: string | null;
  email: string | null;
  smsOptOut: boolean;
  emailOptOut: boolean;
}

type Outcome = { channel: 'sms' | 'email'; status: 'sent' | 'failed' | 'skipped'; error?: string };

export async function notifyOrder(
  template: TemplateName,
  target: NotifyTarget,
  ctx: TemplateContext,
): Promise<Outcome[]> {
  const settings = await getSettings();
  const content = render(template, ctx);
  const outcomes: Outcome[] = [];

  let smsDelivered = false;
  if (settings.sms_enabled && target.phone && !target.smsOptOut) {
    const result = await sendSms(target.phone, content.sms);
    smsDelivered = result.ok;
    outcomes.push({
      channel: 'sms',
      status: result.ok ? 'sent' : 'failed',
      error: result.error,
    });
    await log(target.orderId, 'sms', target.phone, template, result);
  } else if (target.phone) {
    outcomes.push({ channel: 'sms', status: 'skipped' });
    await log(target.orderId, 'sms', target.phone, template, {
      ok: false, skipped: true,
      error: target.smsOptOut ? 'customer opted out' : 'sms disabled',
    });
  }

  // Email always goes out for the confirmation; for later updates it is the
  // fallback when SMS could not be delivered.
  const emailWanted =
    settings.email_enabled && target.email && !target.emailOptOut &&
    (template === 'order_confirmed' || !smsDelivered);

  if (emailWanted) {
    const result = await sendEmail(target.email!, content.subject, content.html, content.text);
    outcomes.push({
      channel: 'email',
      status: result.ok ? 'sent' : 'failed',
      error: result.error,
    });
    await log(target.orderId, 'email', target.email!, template, result);
  }

  return outcomes;
}

interface SendResult { ok: boolean; id?: string; error?: string; skipped?: boolean }

async function log(
  orderId: string, channel: 'sms' | 'email', recipient: string,
  template: string, result: SendResult,
) {
  try {
    await sql`
      insert into notifications (order_id, channel, recipient, template, status, provider_id, error)
      values (${orderId}, ${channel}, ${recipient}, ${template},
              ${result.skipped ? 'skipped' : result.ok ? 'sent' : 'failed'},
              ${result.id ?? null}, ${result.error ?? null})
    `;
  } catch (err) {
    console.error('[notify] could not write notification log:', err);
  }
}

async function sendSms(to: string, body: string): Promise<SendResult> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM_NUMBER;

  if (!sid || !token || !from) {
    // Not configured is a normal state in development; log and let email carry it.
    console.info(`[sms:dev] to=${to} body=${body}`);
    return { ok: false, error: 'twilio not configured' };
  }

  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: to, From: from, Body: body }),
      signal: AbortSignal.timeout(8_000),
    });
    const data = (await res.json()) as { sid?: string; message?: string };
    if (!res.ok) return { ok: false, error: data.message ?? `twilio http ${res.status}` };
    return { ok: true, id: data.sid };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'sms send failed' };
  }
}

async function sendEmail(
  to: string, subject: string, html: string, text: string,
): Promise<SendResult> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.NOTIFICATION_FROM_EMAIL;

  if (!key || !from) {
    console.info(`[email:dev] to=${to} subject=${subject}`);
    return { ok: false, error: 'resend not configured' };
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject, html, text }),
      signal: AbortSignal.timeout(8_000),
    });
    const data = (await res.json()) as { id?: string; message?: string };
    if (!res.ok) return { ok: false, error: data.message ?? `resend http ${res.status}` };
    return { ok: true, id: data.id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'email send failed' };
  }
}

/** Build the template context from an order row. */
export function contextFor(
  order: {
    order_number: string; contact_name: string | null; total_cents: number;
    eta_window_start: Date | string | null; eta_window_end: Date | string | null;
    tracking_token?: string | null;
  },
  businessName: string,
  origin: string,
  timeZone: string,
): TemplateContext {
  let etaWindow: string | null = null;
  if (order.eta_window_start && order.eta_window_end) {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' });
    etaWindow = `${fmt.format(new Date(order.eta_window_start))} and ${fmt.format(new Date(order.eta_window_end))}`;
  }
  return {
    businessName,
    orderNumber: order.order_number,
    customerName: order.contact_name,
    totalCents: order.total_cents,
    etaWindow,
    trackUrl: `${origin}/order/${order.order_number}${order.tracking_token ? `?t=${order.tracking_token}` : ''}`,
  };
}
