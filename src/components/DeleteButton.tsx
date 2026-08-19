'use client';

import { useTransition } from 'react';
import { deleteAddress, forgetCard } from '@/app/account/actions';

/** Destructive action with a confirmation, so a mis-tap on a phone is recoverable. */
export default function DeleteButton({
  id,
  kind,
  label,
}: {
  id: string;
  kind: 'address' | 'card';
  label: string;
}) {
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        if (!confirm(`Remove ${label}?`)) return;
        startTransition(async () => {
          if (kind === 'address') await deleteAddress(id);
          else await forgetCard(id);
        });
      }}
      className="shrink-0 rounded-lg px-2 py-1 text-sm font-medium underline disabled:opacity-50"
    >
      {pending ? 'Removing…' : 'Remove'}
      <span className="sr-only"> {label}</span>
    </button>
  );
}
