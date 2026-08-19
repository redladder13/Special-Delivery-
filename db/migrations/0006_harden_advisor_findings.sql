-- Hardening for two findings from Supabase's database linter.
--
-- 1. `_migrations` is created by scripts/migrate.mjs before any migration runs,
--    so it never got RLS. It sits in the `public` schema, which Supabase exposes
--    through PostgREST, meaning the anon key could read it. It only holds
--    migration filenames, but there is no reason to publish those.
--
-- 2. `touch_updated_at` had a mutable search_path. It is a SECURITY INVOKER
--    trigger so the risk is low, but pinning the path is free.
--
-- The 18 "RLS enabled, no policy" notices the linter also reports are the
-- intended design, not a gap: every table is default-deny and the app reaches
-- the database as `postgres`, which has BYPASSRLS. A leaked anon key gets
-- nothing. See the header of 0001_init.sql.

do $$
begin
  if to_regclass('public._migrations') is not null then
    execute 'alter table public._migrations enable row level security';
  end if;
end $$;

create or replace function touch_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end $$;
