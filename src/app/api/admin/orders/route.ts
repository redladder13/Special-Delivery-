import { getBoardOrders } from '@/lib/admin';
import { AuthError, requireOperator } from '@/lib/auth';
import { fail, ok } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** Polled by the board every 10 seconds. */
export async function GET() {
  try {
    await requireOperator(['kitchen', 'admin']);
  } catch (err) {
    if (err instanceof AuthError) return fail(err.message, 'unauthorized', 401);
    throw err;
  }
  return ok(await getBoardOrders());
}
