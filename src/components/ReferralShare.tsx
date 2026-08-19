'use client';

import { useState } from 'react';

/** Share sheet on a phone, clipboard everywhere else. */
export default function ReferralShare({ code, link }: { code: string; link: string }) {
  const [copied, setCopied] = useState(false);

  async function share() {
    const text = `Try this — one great item, delivered across the Rogue Valley. Use my code ${code}.`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Order with me', text, url: link });
        return;
      } catch {
        // The user dismissed the sheet; fall through to copying.
      }
    }
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="mt-3">
      <p className="font-mono text-2xl font-bold tracking-wider">{code}</p>
      <p className="mt-1 break-all text-sm text-stone-600 dark:text-stone-400">{link}</p>
      <button
        type="button"
        onClick={share}
        className="mt-3 min-h-11 w-full rounded-xl bg-stone-900 px-4 font-semibold text-white dark:bg-white dark:text-stone-900"
      >
        Share my link
      </button>
      <p aria-live="polite" className="mt-1 text-sm text-green-700 dark:text-green-300">
        {copied ? 'Link copied.' : ''}
      </p>
    </div>
  );
}
