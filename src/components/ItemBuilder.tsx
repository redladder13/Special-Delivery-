'use client';

import { useId, useState } from 'react';
import { formatCents } from '@/lib/money';
import type { Ingredient, SignatureLine } from '@/lib/types';

/**
 * Per-item customisation.
 *
 * Two rules from the brief drive the whole component:
 *   * Removals only. Every ingredient starts checked; unchecking takes it off.
 *     There are no additions, no substitutions and no price changes.
 *   * Each item in the order is customised independently — someone ordering
 *     three may want different removals on each — so state is per line, never
 *     shared across the quantity.
 *
 * Accessibility: real checkboxes with real labels, so keyboard and screen
 * reader users get the native behaviour. Removal is announced in text
 * ("Removed"), never signalled by colour alone.
 */
export default function ItemBuilder({
  ingredients,
  lines,
  itemName,
  itemPriceCents,
  instructionsMax,
  onChange,
}: {
  ingredients: Ingredient[];
  lines: SignatureLine[];
  itemName: string;
  itemPriceCents: number;
  instructionsMax: number;
  onChange: (lines: SignatureLine[]) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(lines[0]?.key ?? null);

  function newLine(): SignatureLine {
    return { key: crypto.randomUUID(), removedIngredientIds: [], specialInstructions: '' };
  }

  function setQuantity(next: number) {
    const clamped = Math.max(0, Math.min(20, next));
    if (clamped === lines.length) return;
    if (clamped > lines.length) {
      const added = Array.from({ length: clamped - lines.length }, newLine);
      onChange([...lines, ...added]);
      setExpanded(added[0].key);
    } else {
      onChange(lines.slice(0, clamped));
    }
  }

  function updateLine(key: string, patch: Partial<SignatureLine>) {
    onChange(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function toggleIngredient(key: string, ingredientId: string, removed: boolean) {
    const line = lines.find((l) => l.key === key);
    if (!line) return;
    updateLine(key, {
      removedIngredientIds: removed
        ? [...new Set([...line.removedIngredientIds, ingredientId])]
        : line.removedIngredientIds.filter((id) => id !== ingredientId),
    });
  }

  return (
    <section aria-labelledby="build-heading" className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-800">
      <h2 id="build-heading" className="text-lg font-semibold">
        How many, and how do you want them?
      </h2>

      <div className="mt-4 flex items-center justify-between rounded-xl bg-stone-100 p-3 dark:bg-stone-800">
        <div>
          <p className="font-medium">{itemName}</p>
          <p className="text-sm text-stone-600 dark:text-stone-300">
            {formatCents(itemPriceCents)} each
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setQuantity(lines.length - 1)}
            disabled={lines.length === 0}
            aria-label={`Remove one ${itemName}`}
            className="h-11 w-11 rounded-full bg-white text-xl font-semibold shadow-sm ring-1 ring-stone-300 disabled:opacity-40 dark:bg-stone-900 dark:ring-stone-700"
          >
            −
          </button>
          <output
            aria-live="polite"
            aria-label={`${lines.length} ${itemName} in your order`}
            className="w-8 text-center text-lg font-semibold tabular-nums"
          >
            {lines.length}
          </output>
          <button
            type="button"
            onClick={() => setQuantity(lines.length + 1)}
            aria-label={`Add one ${itemName}`}
            className="h-11 w-11 rounded-full bg-brand-600 text-xl font-semibold text-white shadow-sm"
          >
            +
          </button>
        </div>
      </div>

      {lines.length === 0 && (
        <p className="mt-4 text-sm text-stone-600 dark:text-stone-300">
          Add at least one to get started.
        </p>
      )}

      <ul className="mt-4 space-y-3">
        {lines.map((line, index) => (
          <LineEditor
            key={line.key}
            line={line}
            index={index}
            itemName={itemName}
            ingredients={ingredients}
            instructionsMax={instructionsMax}
            expanded={expanded === line.key}
            onToggleExpanded={() => setExpanded(expanded === line.key ? null : line.key)}
            onToggleIngredient={(id, removed) => toggleIngredient(line.key, id, removed)}
            onInstructions={(value) => updateLine(line.key, { specialInstructions: value })}
            onRemove={() => onChange(lines.filter((l) => l.key !== line.key))}
          />
        ))}
      </ul>
    </section>
  );
}

function LineEditor({
  line, index, itemName, ingredients, instructionsMax,
  expanded, onToggleExpanded, onToggleIngredient, onInstructions, onRemove,
}: {
  line: SignatureLine;
  index: number;
  itemName: string;
  ingredients: Ingredient[];
  instructionsMax: number;
  expanded: boolean;
  onToggleExpanded: () => void;
  onToggleIngredient: (ingredientId: string, removed: boolean) => void;
  onInstructions: (value: string) => void;
  onRemove: () => void;
}) {
  const panelId = useId();
  const removedNames = ingredients
    .filter((i) => line.removedIngredientIds.includes(i.id))
    .map((i) => i.name);

  return (
    <li className="rounded-xl border border-stone-200 dark:border-stone-700">
      <div className="flex items-center gap-2 p-3">
        <button
          type="button"
          onClick={onToggleExpanded}
          aria-expanded={expanded}
          aria-controls={panelId}
          className="flex-1 text-left"
        >
          <span className="font-medium">
            {itemName} #{index + 1}
          </span>
          <span className="mt-0.5 block text-sm text-stone-600 dark:text-stone-300">
            {removedNames.length === 0
              ? 'Everything on it'
              : `No ${removedNames.join(', no ')}`}
          </span>
        </button>
        <button
          type="button"
          onClick={onRemove}
          className="min-h-11 rounded-lg px-3 py-2 text-sm font-medium text-stone-600 underline dark:text-stone-300"
        >
          Remove<span className="sr-only"> {itemName} number {index + 1}</span>
        </button>
      </div>

      <div id={panelId} hidden={!expanded} className="border-t border-stone-200 p-3 dark:border-stone-700">
        <fieldset>
          <legend className="text-sm font-medium">
            Uncheck anything you do not want. The price stays the same.
          </legend>
          <ul className="mt-2 space-y-1">
            {ingredients.map((ingredient) => {
              const removed = line.removedIngredientIds.includes(ingredient.id);
              const inputId = `${line.key}-${ingredient.id}`;
              return (
                <li key={ingredient.id}>
                  <label
                    htmlFor={inputId}
                    className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-stone-50 dark:hover:bg-stone-800"
                  >
                    <input
                      id={inputId}
                      type="checkbox"
                      checked={!removed}
                      disabled={!ingredient.is_removable}
                      onChange={(e) => onToggleIngredient(ingredient.id, !e.target.checked)}
                      className="h-5 w-5 shrink-0 rounded border-stone-400 text-brand-600 disabled:opacity-50"
                    />
                    <span className="flex-1">
                      <span className={removed ? 'line-through decoration-2' : undefined}>
                        {ingredient.name}
                      </span>
                      {/* Text, not colour, carries the state. */}
                      {removed && (
                        <span className="ml-2 rounded bg-stone-200 px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide dark:bg-stone-700">
                          Removed
                        </span>
                      )}
                      {!ingredient.is_removable && (
                        <span className="ml-2 text-xs text-stone-500 dark:text-stone-400">
                          (always included)
                        </span>
                      )}
                      {ingredient.is_allergen && ingredient.allergen_note && (
                        <span className="block text-xs text-stone-500 dark:text-stone-400">
                          {ingredient.allergen_note}
                        </span>
                      )}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>

        <div className="mt-3">
          <label htmlFor={`${line.key}-notes`} className="block text-sm font-medium">
            Notes for this one <span className="font-normal text-stone-500">(optional)</span>
          </label>
          <textarea
            id={`${line.key}-notes`}
            rows={2}
            maxLength={instructionsMax}
            value={line.specialInstructions ?? ''}
            onChange={(e) => onInstructions(e.target.value)}
            aria-describedby={`${line.key}-notes-help`}
            placeholder="Well done, cut in squares…"
            className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-base dark:border-stone-700 dark:bg-stone-950"
          />
          <p id={`${line.key}-notes-help`} className="mt-1 text-xs text-stone-500 dark:text-stone-400">
            {(line.specialInstructions ?? '').length} of {instructionsMax} characters.
          </p>
        </div>
      </div>
    </li>
  );
}
