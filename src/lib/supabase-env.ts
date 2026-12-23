/**
 * Supabase env values, normalized.
 *
 * The live Vercel NEXT_PUBLIC_SUPABASE_URL was entered as
 * https://<ref>.supabase.com — project URLs live on .supabase.co, and the
 * .com host does not resolve, so every browser auth call died with
 * "Failed to fetch". Rewrite that one known typo (and stray whitespace /
 * trailing slashes) wherever the URL is read, so sign-in works even before
 * the env var itself is corrected in Vercel. The anon key cannot be fixed
 * in code: if it is truncated, auth returns 401 and the full key must be
 * pasted into Vercel from the Supabase dashboard.
 */
export function supabaseUrl(): string | undefined {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!raw) return undefined;
  return raw.replace(/\.supabase\.com(?=\/|$)/, '.supabase.co').replace(/\/+$/, '');
}

export function supabaseAnonKey(): string | undefined {
  return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || undefined;
}
