'use client';

/** Clears the passcode admin cookie. Supabase sessions expire on their own. */
export default function AdminSignOut() {
  async function signOut() {
    await fetch('/api/admin/login', { method: 'DELETE' }).catch(() => {});
    window.location.href = '/signin?next=/admin';
  }
  return (
    <button
      type="button"
      onClick={signOut}
      className="shrink-0 rounded-lg px-3 py-2 text-sm font-medium hover:bg-stone-100 dark:hover:bg-stone-800"
    >
      Sign out
    </button>
  );
}
