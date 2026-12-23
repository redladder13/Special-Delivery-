'use client';

import { useState } from 'react';
import { createBrowserClient } from '@supabase/ssr';
import { supabaseAnonKey, supabaseUrl } from '@/lib/supabase-env';

/** Email + password, with a magic link as the no-password path. Both are
 *  Supabase Auth; the session cookie is what the server reads. */
export default function SignInForm({ next }: { next: string }) {
  const [mode, setMode] = useState<'password' | 'link'>('password');
  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);

  function client() {
    return createBrowserClient(supabaseUrl()!, supabaseAnonKey()!);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const supabase = client();
      if (mode === 'link') {
        const { error } = await supabase.auth.signInWithOtp({
          email,
          options: { emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}` },
        });
        setMessage(
          error
            ? { kind: 'error', text: error.message }
            : { kind: 'info', text: 'Check your email for a sign-in link.' },
        );
        return;
      }

      if (isSignUp) {
        const { data, error } = await supabase.auth.signUp({
          email, password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
          },
        });
        if (error) setMessage({ kind: 'error', text: error.message });
        else if (!data.session)
          setMessage({ kind: 'info', text: 'Check your email to confirm your account, then sign in.' });
        else window.location.href = next;
        return;
      }
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setMessage({ kind: 'error', text: error.message });
      else window.location.href = next;
    } catch {
      setMessage({ kind: 'error', text: 'Could not sign in just now.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-6 space-y-4">
      <div>
        <label htmlFor="email" className="block text-sm font-medium">Email</label>
        <input
          id="email" type="email" required autoComplete="email"
          value={email} onChange={(e) => setEmail(e.target.value)}
          className="mt-1 w-full rounded-xl border border-stone-300 px-4 py-3 text-base dark:border-stone-700 dark:bg-stone-950"
        />
      </div>

      {mode === 'password' && (
        <div>
          <label htmlFor="password" className="block text-sm font-medium">Password</label>
          <input
            id="password" type="password" required minLength={8}
            autoComplete={isSignUp ? 'new-password' : 'current-password'}
            value={password} onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded-xl border border-stone-300 px-4 py-3 text-base dark:border-stone-700 dark:bg-stone-950"
          />
        </div>
      )}

      <button
        type="submit" disabled={busy}
        className="w-full rounded-xl bg-brand-600 px-4 py-3 font-semibold text-white disabled:opacity-50"
      >
        {busy ? 'Working…' : mode === 'link' ? 'Email me a link' : isSignUp ? 'Create account' : 'Sign in'}
      </button>

      <div aria-live="polite">
        {message && (
          <p className={`text-sm ${message.kind === 'error' ? 'text-red-700 dark:text-red-300' : 'text-green-700 dark:text-green-300'}`}>
            {message.text}
          </p>
        )}
      </div>

      <div className="flex flex-wrap gap-4 text-sm">
        <button type="button" onClick={() => setMode(mode === 'link' ? 'password' : 'link')} className="underline">
          {mode === 'link' ? 'Use a password instead' : 'Email me a link instead'}
        </button>
        {mode === 'password' && (
          <button type="button" onClick={() => setIsSignUp(!isSignUp)} className="underline">
            {isSignUp ? 'I already have an account' : 'Create an account'}
          </button>
        )}
      </div>
    </form>
  );
}
