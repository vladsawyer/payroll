import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SQL } from 'bun';
import { hasDb, uid } from './int-helpers';

const d = describe.if(hasDb);

const baseUrl = process.env.DATABASE_URL ?? '';
const tmpDbName = `payroll_trgm_test_${Date.now()}`;

function urlWithDb(name: string): string {
  const u = new URL(baseUrl);
  u.pathname = `/${name}`;
  return u.toString();
}

const MIGRATIONS_DIR = join(import.meta.dir, 'drizzle');

/** Apply every drizzle SQL migration (ordered) to `db`. */
async function applyMigrations(db: SQL) {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const f of files) {
    const sql = readFileSync(join(MIGRATIONS_DIR, f), 'utf8');
    for (const stmt of sql.split('--> statement-breakpoint')) {
      const trimmed = stmt.trim();
      if (trimmed) await db.unsafe(trimmed);
    }
  }
}

let admin: SQL;
let fresh: SQL;

d('pg_trgm fresh-DB migration (live Postgres)', () => {
  beforeAll(async () => {
    admin = new SQL(baseUrl);
    await admin.unsafe(`DROP DATABASE IF EXISTS ${tmpDbName}`);
    await admin.unsafe(`CREATE DATABASE ${tmpDbName}`);
    fresh = new SQL(urlWithDb(tmpDbName));
  });

  afterAll(async () => {
    await fresh?.end();
    if (admin) {
      await admin.unsafe(`DROP DATABASE IF EXISTS ${tmpDbName} WITH (FORCE)`);
      await admin.end();
    }
  });

  // 1 — fresh migration succeeds end-to-end
  test('fresh DB migration completes (regression: trgm indexes need the extension)', async () => {
    // Sanity: a truly empty DB has no pg_trgm yet.
    const before = await fresh`SELECT 1 FROM pg_extension WHERE extname='pg_trgm'`;
    expect(before.length).toBe(0);
    await applyMigrations(fresh);
    const tables = await fresh`SELECT count(*)::int n FROM pg_tables WHERE schemaname='public'`;
    expect(tables[0].n).toBeGreaterThan(0);
  });

  // 2 — extension present
  test('pg_trgm extension present after migration', async () => {
    const r = await fresh`SELECT 1 FROM pg_extension WHERE extname='pg_trgm'`;
    expect(r.length).toBe(1);
  });

  // 3 — trigram GIN index usable for search
  test('trigram GIN index services similarity search', async () => {
    await fresh`INSERT INTO developers (id, name, created_at, updated_at)
                VALUES (${uid()}, 'Ivan Petrov', now(), now())`;
    await fresh`INSERT INTO developers (id, name, created_at, updated_at)
                VALUES (${uid()}, 'Petr Sidorov', now(), now())`;
    const rows = await fresh`SELECT name FROM developers WHERE name % 'Petrov'`;
    const names = rows.map((r: { name: string }) => r.name);
    expect(names).toContain('Ivan Petrov');
  });

  // 4 — idempotent re-run
  test('CREATE EXTENSION IF NOT EXISTS pg_trgm is idempotent', async () => {
    await fresh.unsafe('CREATE EXTENSION IF NOT EXISTS pg_trgm');
    await fresh.unsafe('CREATE EXTENSION IF NOT EXISTS pg_trgm');
    const r = await fresh`SELECT 1 FROM pg_extension WHERE extname='pg_trgm'`;
    expect(r.length).toBe(1);
  });
});
