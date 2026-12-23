import 'server-only';
import { sql } from './db';

/**
 * Menu changes that must reach the live database even when nobody can run
 * migrations against it (no local DATABASE_URL; the Vercel secret cannot be
 * read back). Each change is idempotent and mirrors its migration file, so
 * applying the migration later — or this running on every cold start — is a
 * no-op. Add future operator menu changes here AND as a migration.
 *
 * 0009 (2026-12-22): add Bacon + Red onion; deactivate Pepsi + Root beer.
 */
async function applyMenuSync(): Promise<void> {
  await sql`
    insert into ingredients (name, description, is_removable, is_allergen, allergen_note, sort_order, active)
    values
      ('Bacon',     null, true, false, null, 55, true),
      ('Red onion', null, true, false, null, 70, true)
    on conflict do nothing
  `;
  await sql`
    update drinks set active = false
     where name in ('Pepsi', 'Root beer') and active
  `;
}

let syncPromise: Promise<void> | null = null;
let lastFailureAt = 0;
const FAILURE_COOLDOWN_MS = 60_000;

/**
 * Run the menu sync at most once per process (concurrent callers share the
 * same promise). Never throws: a sync failure must not break the storefront,
 * which can still serve the menu already in the database. After a failure,
 * retry at most once a minute so a transient DB blip on cold start does not
 * pin the old menu for the life of the process.
 */
export async function ensureMenuSync(): Promise<void> {
  if (!syncPromise) {
    if (Date.now() - lastFailureAt < FAILURE_COOLDOWN_MS) return;
    syncPromise = applyMenuSync().catch((err) => {
      lastFailureAt = Date.now();
      syncPromise = null;
      console.error('menu sync failed; serving existing menu', err);
    });
  }
  await syncPromise;
}
