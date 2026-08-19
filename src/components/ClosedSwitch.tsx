'use client';

import { useState, useTransition } from 'react';
import { toggleClosedNow } from '@/app/admin/actions';

/** The "we're closed" kill switch, sized to be hit from a phone in a kitchen. */
export default function ClosedSwitch({ closed }: { closed: boolean }) {
  const [isClosed, setIsClosed] = useState(closed);
  const [pending, startTransition] = useTransition();

  return (
    <div className="mt-3">
      <button
        type="button"
        disabled={pending}
        aria-pressed={isClosed}
        onClick={() => {
          const next = !isClosed;
          setIsClosed(next);
          startTransition(async () => {
            try {
              await toggleClosedNow(next);
            } catch {
              setIsClosed(!next); // roll back an optimistic flip that failed
            }
          });
        }}
        className={`min-h-14 w-full rounded-xl px-4 text-base font-bold text-white disabled:opacity-60 ${
          isClosed ? 'bg-red-700' : 'bg-green-700'
        }`}
      >
        {pending ? 'Saving…' : isClosed ? 'CLOSED — tap to reopen' : 'OPEN — tap to close now'}
      </button>
      <p aria-live="polite" className="mt-2 text-sm text-stone-600 dark:text-stone-400">
        {isClosed
          ? 'New ASAP orders are being turned away.'
          : 'Taking orders during opening hours.'}
      </p>
    </div>
  );
}
