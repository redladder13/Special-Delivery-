'use client';

import { useState, useTransition } from 'react';
import { setCouponActive, setZoneEnabled } from '@/app/admin/actions';

/** On/off switch for a zone or coupon, with an optimistic flip. */
export default function ToggleButton({
  id,
  enabled,
  kind,
  label,
}: {
  id: string;
  enabled: boolean;
  kind: 'zone' | 'coupon';
  label: string;
}) {
  const [on, setOn] = useState(enabled);
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      disabled={pending}
      aria-pressed={on}
      onClick={() => {
        const next = !on;
        setOn(next);
        startTransition(async () => {
          try {
            if (kind === 'zone') await setZoneEnabled(id, next);
            else await setCouponActive(id, next);
          } catch {
            setOn(!next);
          }
        });
      }}
      className={`min-h-9 rounded-lg px-3 text-sm font-semibold ring-1 disabled:opacity-60 ${
        on ? 'bg-green-700 text-white ring-green-700' : 'ring-stone-300 dark:ring-stone-600'
      }`}
    >
      {on ? 'On' : 'Off'}
      <span className="sr-only"> — {label}</span>
    </button>
  );
}
