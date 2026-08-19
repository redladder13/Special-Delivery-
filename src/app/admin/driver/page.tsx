import { requireOperator } from '@/lib/auth';
import { getDriverOrders } from '@/lib/admin';
import { getSettings } from '@/lib/settings';
import DriverList from '@/components/DriverList';

export const dynamic = 'force-dynamic';

export default async function DriverPage() {
  await requireOperator(['driver', 'kitchen', 'admin']);
  const [orders, settings] = await Promise.all([getDriverOrders(), getSettings()]);
  return <DriverList initialOrders={orders} timezone={settings.timezone} />;
}
