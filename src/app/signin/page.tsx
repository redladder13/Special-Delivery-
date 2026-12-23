import AdminPasscodeForm from '@/components/AdminPasscodeForm';
import SignInForm from '@/components/SignInForm';
import { adminPasscodeConfigured } from '@/lib/admin-passcode';
import { supabaseAnonKey, supabaseUrl } from '@/lib/supabase-env';

export const dynamic = 'force-dynamic';

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawNext = typeof params.next === 'string' ? params.next : '/account';
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/account';
  const configured = Boolean(
    supabaseUrl() && supabaseAnonKey(),
  );

  return (
    <main id="main" className="mx-auto max-w-md px-4 py-10">
      <h1 className="text-2xl font-bold">Sign in</h1>
      {configured ? (
        <SignInForm next={next} />
      ) : (
        <p className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-950 dark:text-amber-100 dark:ring-amber-900">
          Accounts are not configured on this deployment. Set NEXT_PUBLIC_SUPABASE_URL and
          NEXT_PUBLIC_SUPABASE_ANON_KEY to enable sign-in. Ordering as a guest still works.
        </p>
      )}
      <section className="mt-10 border-t border-stone-200 pt-6 dark:border-stone-800">
        <h2 className="text-lg font-semibold">Staff admin</h2>
        {adminPasscodeConfigured() ? (
          <AdminPasscodeForm next={next} />
        ) : (
          <p className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-950 dark:text-amber-100 dark:ring-amber-900">
            Admin passcode is not set up yet. In Vercel, open this project → Settings →
            Environment Variables, add <strong>ADMIN_PASSWORD</strong> with a password only
            staff know, then redeploy. After that, sign in here with that password.
          </p>
        )}
      </section>
      <p className="mt-6 text-sm">
        <a href="/" className="underline">Back to ordering</a>
      </p>
    </main>
  );
}
