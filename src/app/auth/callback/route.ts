import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { supabaseAnonKey, supabaseUrl } from '@/lib/supabase-env';

/** Exchanges the Supabase magic-link / sign-up confirmation code for a session. */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  const rawNext = request.nextUrl.searchParams.get('next') ?? '/account';
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/account';
  const url = supabaseUrl();
  const key = supabaseAnonKey();
  if (code && url && key) {
    const cookieStore = await cookies();
    const supabase = createServerClient(url, key, {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (list: { name: string; value: string; options?: Record<string, unknown> }[]) => {
          for (const { name, value, options } of list) {
            cookieStore.set(name, value, options as never);
          }
        },
      },
    });
    await supabase.auth.exchangeCodeForSession(code).catch(() => undefined);
  }
  return NextResponse.redirect(new URL(next, request.nextUrl.origin));
}
