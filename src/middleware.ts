import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { supabaseAnonKey, supabaseUrl } from '@/lib/supabase-env';

/**
 * Refreshes the Supabase session cookie on navigation.
 *
 * Server Components cannot write cookies, so without this an access token
 * would expire mid-session and the customer would be quietly signed out
 * between page loads.
 */
export async function middleware(request: NextRequest) {
  const response = NextResponse.next({ request });

  const url = supabaseUrl();
  const key = supabaseAnonKey();
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list: { name: string; value: string; options?: Record<string, unknown> }[]) => {
        for (const { name, value, options } of list) {
          response.cookies.set(name, value, options as never);
        }
      },
    },
  });

  // Touching the user is what triggers the refresh. Never let a dead auth
  // backend take the whole site down with it.
  await supabase.auth.getUser().catch(() => null);
  return response;
}

export const config = {
  matcher: [
    // Everything except static assets and the Stripe webhook, whose raw body
    // must not be touched.
    '/((?!_next/static|_next/image|favicon.ico|api/webhooks|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
