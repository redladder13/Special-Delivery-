import { notFound } from 'next/navigation';
import { requireOperator } from '@/lib/auth';
import { getOrderForTicket } from '@/lib/admin';
import { getSettings } from '@/lib/settings';
import { formatCents } from '@/lib/money';

export const dynamic = 'force-dynamic';

/**
 * Kitchen ticket, sized for an 80mm thermal printer and printable from any
 * browser. Everything is black on white with no background fills, because
 * thermal printers render colour as mud and greys as nothing at all.
 */
export default async function TicketPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireOperator(['kitchen', 'admin']);
  const { id } = await params;
  const [order, settings] = await Promise.all([getOrderForTicket(id), getSettings()]);
  if (!order) notFound();

  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: settings.timezone, dateStyle: 'short', timeStyle: 'short',
  });

  return (
    <div className="mx-auto max-w-[80mm] bg-white p-3 font-mono text-black">
      <style>{`
        @media print {
          @page { size: 80mm auto; margin: 3mm; }
          .no-print { display: none !important; }
          body { background: #fff !important; }
        }
      `}</style>

      <p className="no-print mb-3 rounded border border-black p-2 text-sm">
        Print with Ctrl/Cmd+P. This block is hidden on the printed ticket.
      </p>

      <h1 className="text-center text-lg font-bold uppercase">{settings.business_name}</h1>
      <p className="text-center text-2xl font-black">{order.order_number}</p>
      <p className="text-center text-sm">{time.format(new Date(order.created_at))}</p>
      {order.scheduled_for && (
        <p className="text-center text-sm font-bold">
          SCHEDULED {time.format(new Date(order.scheduled_for))}
        </p>
      )}

      <hr className="my-2 border-black" />

      <ul className="space-y-3">
        {order.items.map((item, index) => (
          <li key={index}>
            <p className="text-base font-bold">
              {item.quantity > 1 ? `${item.quantity} x ` : ''}
              {item.name_snapshot.toUpperCase()}
            </p>
            {item.removals.map((removal) => (
              <p key={removal} className="text-xl font-black leading-tight">
                ** NO {removal.toUpperCase()} **
              </p>
            ))}
            {item.special_instructions && (
              <p className="text-base font-bold">! {item.special_instructions}</p>
            )}
          </li>
        ))}
      </ul>

      {order.special_instructions && (
        <>
          <hr className="my-2 border-black" />
          <p className="text-base font-black uppercase">Notes / allergies</p>
          <p className="text-base font-bold">{order.special_instructions}</p>
        </>
      )}

      <hr className="my-2 border-black" />

      <p className="text-sm font-bold">{order.contact_name}</p>
      <p className="text-sm">{order.contact_phone}</p>
      <p className="text-sm">
        {order.address_line1}
        {order.address_line2 ? `, ${order.address_line2}` : ''}
      </p>
      <p className="text-sm">
        {order.address_city}, {order.address_postal}
      </p>
      {order.delivery_notes && <p className="text-sm font-bold">{order.delivery_notes}</p>}

      <hr className="my-2 border-black" />

      <p className="flex justify-between text-base font-bold">
        <span>TOTAL</span>
        <span>{formatCents(order.total_cents)}</span>
      </p>
      <p className="text-center text-base font-black">
        {order.payment_method === 'cash'
          ? order.payment_status === 'paid'
            ? 'CASH COLLECTED'
            : `COLLECT ${formatCents(order.total_cents)} CASH`
          : order.payment_status === 'paid'
            ? 'PAID ONLINE'
            : `NOT PAID (${order.payment_status.toUpperCase()})`}
      </p>
    </div>
  );
}
