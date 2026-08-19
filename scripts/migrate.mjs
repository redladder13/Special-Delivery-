// Applies db/migrations/*.sql in filename order, tracking what has run.
// Usage: DATABASE_URL=... node scripts/migrate.mjs
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');
const sql = postgres(url, { max: 1, onnotice: () => {} });

await sql`create table if not exists _migrations (
  name text primary key, applied_at timestamptz not null default now()
)`;
// This table lives in `public`, which Supabase exposes through PostgREST.
// It only holds filenames, but there is no reason to publish them.
await sql`alter table _migrations enable row level security`;

const applied = new Set((await sql`select name from _migrations`).map((r) => r.name));
const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();

for (const file of files) {
  if (applied.has(file)) {
    console.log(`- skip ${file}`);
    continue;
  }
  const body = await readFile(path.join(dir, file), 'utf8');
  await sql.begin(async (tx) => {
    await tx.unsafe(body);
    await tx`insert into _migrations (name) values (${file})`;
  });
  console.log(`+ applied ${file}`);
}

await sql.end();
console.log('Migrations up to date.');
