import { requireOperator } from '@/lib/auth';
import { getBoardOrders } from '@/lib/admin';
import { getSettings } from '@/lib/settings';
import OrderBoard from '@/components/OrderBoard';

export const dynamic = 'force-dynamic';

export default async function BoardPage() {
  await requireOperator(['kitchen', 'admin']);
  const [orders, settings] = await Promise.all([getBoardOrders(), getSettings()]);

  return (
    <OrderBoard
      initialOrders={orders}
      timezone={settings.timezone}
      closedNow={settings.closed_now}
    />
  );
}
