'use client';

import { useState } from 'react';

/** Staff passcode login. The password is checked server-side against the
 *  ADMIN_PASSWORD environment variable; success sets a signed cookie. */
export default function AdminPasscodeForm({ next }: { next: string }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok: boolean; error?: { message: string } }
        | null;
      if (res.ok && data?.ok) {
        window.location.href = next.startsWith('/admin') ? next : '/admin';
        return;
      }
      setError(data?.error?.message ?? 'Could not sign in just now.');
    } catch {
      setError('Could not sign in just now.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-4 space-y-4">
      <div>
        <label htmlFor="admin-password" className="block text-sm font-medium">
          Admin password
        </label>
        <input
          id="admin-password"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-1 w-full rounded-xl border border-stone-300 px-4 py-3 text-base dark:border-stone-700 dark:bg-stone-950"
        />
      </div>
      <button
        type="submit"
        disabled={busy}
        className="w-full rounded-xl bg-brand-600 px-4 py-3 font-semibold text-white disabled:opacity-50"
      >
        {busy ? 'Working…' : 'Open admin'}
      </button>
      <div aria-live="polite">
        {error && <p className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      </div>
    </form>
  );
}
