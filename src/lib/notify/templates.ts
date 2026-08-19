import { formatCents } from '../money';

export type TemplateName =
  | 'order_confirmed'
  | 'in_kitchen'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled'
  | 'refunded';

export interface TemplateContext {
  businessName: string;
  orderNumber: string;
  customerName: string | null;
  totalCents: number;
  etaWindow: string | null;
  trackUrl: string;
}

interface Rendered {
  sms: string;
  subject: string;
  html: string;
  text: string;
}

/** SMS is the primary channel for food delivery, so it leads and stays short. */
export function render(name: TemplateName, ctx: TemplateContext): Rendered {
  const first = ctx.customerName?.split(' ')[0] ?? 'there';

  const bodies: Record<TemplateName, { sms: string; subject: string; line: string }> = {
    order_confirmed: {
      sms: `${ctx.businessName}: order ${ctx.orderNumber} confirmed, ${formatCents(ctx.totalCents)}.` +
        `${ctx.etaWindow ? ` Arriving ${ctx.etaWindow}.` : ''} Track: ${ctx.trackUrl}`,
      subject: `Order ${ctx.orderNumber} confirmed`,
      line: `Thanks ${first} — we have your order.${ctx.etaWindow ? ` We expect to hand it over between ${ctx.etaWindow}.` : ''}`,
    },
    in_kitchen: {
      sms: `${ctx.businessName}: order ${ctx.orderNumber} is in the kitchen. ${ctx.trackUrl}`,
      subject: `Order ${ctx.orderNumber} is in the kitchen`,
      line: 'We have started making your order.',
    },
    out_for_delivery: {
      sms: `${ctx.businessName}: order ${ctx.orderNumber} is out for delivery.` +
        `${ctx.etaWindow ? ` Arriving ${ctx.etaWindow}.` : ''} ${ctx.trackUrl}`,
      subject: `Order ${ctx.orderNumber} is on the way`,
      line: 'Your order has left with the driver.',
    },
    delivered: {
      sms: `${ctx.businessName}: order ${ctx.orderNumber} delivered. Enjoy.`,
      subject: `Order ${ctx.orderNumber} delivered`,
      line: 'Your order has been delivered. Enjoy.',
    },
    cancelled: {
      sms: `${ctx.businessName}: order ${ctx.orderNumber} was cancelled. Any charge is being released.`,
      subject: `Order ${ctx.orderNumber} cancelled`,
      line: 'Your order has been cancelled. Any authorised charge is being released.',
    },
    refunded: {
      sms: `${ctx.businessName}: a refund for order ${ctx.orderNumber} is on its way back to you.`,
      subject: `Refund issued for order ${ctx.orderNumber}`,
      line: 'We have issued a refund. It usually lands within a few business days.',
    },
  };

  const body = bodies[name];
  const html = `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;line-height:1.5;color:#1c1917">
  <h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(body.subject)}</h1>
  <p style="margin:0 0 12px">${escapeHtml(body.line)}</p>
  <p style="margin:0 0 12px"><strong>Order:</strong> ${escapeHtml(ctx.orderNumber)}<br>
     <strong>Total:</strong> ${formatCents(ctx.totalCents)}</p>
  <p style="margin:0 0 20px"><a href="${escapeHtml(ctx.trackUrl)}">Track your order</a></p>
  <p style="font-size:12px;color:#78716c;margin:0">${escapeHtml(ctx.businessName)} — reply STOP to any text to opt out of order updates.</p>
</body></html>`;

  return {
    sms: body.sms,
    subject: body.subject,
    html,
    text: `${body.line}\n\nOrder: ${ctx.orderNumber}\nTotal: ${formatCents(ctx.totalCents)}\nTrack: ${ctx.trackUrl}`,
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
