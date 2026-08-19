import { NextRequest, NextResponse } from 'next/server';

/**
 * Shareable referral link. It carries the code to the storefront as a query
 * parameter and also drops a cookie, so the attribution survives the customer
 * wandering off to read the menu and coming back later.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  const clean = code.replace(/[^A-Za-z0-9]/g, '').slice(0, 40).toUpperCase();

  const target = new URL('/', request.url);
  if (clean) target.searchParams.set('ref', clean);

  const response = NextResponse.redirect(target);
  if (clean) {
    response.cookies.set('referral_code', clean, {
      maxAge: 60 * 60 * 24 * 30,
      httpOnly: false, // the order form reads it
      sameSite: 'lax',
      path: '/',
    });
  }
  return response;
}
