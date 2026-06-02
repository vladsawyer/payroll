import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { env } from '@payrollinc/config';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/bun-sql';
import { integer, pgTable, text } from 'drizzle-orm/pg-core';
import { Hono } from 'hono';
import { ConflictError, NotFoundError, PreconditionRequiredError, ValidationError } from './errors';
import { compoundGuardUpdate, expectedVersionSchema, parseIfMatch } from './guards';

// ---------------------------------------------------------------------------
// A. parseIfMatch — pure, no DB
// ---------------------------------------------------------------------------

async function ctxWithIfMatch(value: string | null): Promise<number | { error: unknown }> {
  const app = new Hono();
  let captured: number | { error: unknown } = { error: undefined };
  app.get('/x', (c) => {
    try {
      captured = parseIfMatch(c);
    } catch (e) {
      captured = { error: e };
    }
    return c.json({ ok: true });
  });
  const headers: Record<string, string> = value === null ? {} : { 'If-Match': value };
  await app.request('/x', { headers });
  return captured;
}

describe('A. parseIfMatch (pure)', () => {
  it('1. "3" → 3 (strips quotes)', async () => {
    expect(await ctxWithIfMatch('"3"')).toBe(3);
  });
  it('2. W/"3" → 3 (strips weak validator + quotes)', async () => {
    expect(await ctxWithIfMatch('W/"3"')).toBe(3);
  });
  it('3. bare 3 → 3', async () => {
    expect(await ctxWithIfMatch('3')).toBe(3);
  });
  it('4. 0 → 0 (zero is valid)', async () => {
    expect(await ctxWithIfMatch('"0"')).toBe(0);
  });
  it('5. missing header → PreconditionRequiredError (428)', async () => {
    const r = (await ctxWithIfMatch(null)) as { error: unknown };
    expect(r.error).toBeInstanceOf(PreconditionRequiredError);
    expect((r.error as PreconditionRequiredError).status).toBe(428);
  });
  it('6. garbage → PreconditionRequiredError (not silent NaN)', async () => {
    for (const bad of ['"abc"', '"-1"', '"1.5"', '""']) {
      const r = (await ctxWithIfMatch(bad)) as { error: unknown };
      expect(r.error).toBeInstanceOf(PreconditionRequiredError);
    }
  });
  it('7. Zod body fallback coerces "4"→4 and rejects -1', () => {
    expect(expectedVersionSchema.parse('4')).toBe(4);
    expect(expectedVersionSchema.safeParse(-1).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// B. Typed errors — pure
// ---------------------------------------------------------------------------

describe('B. Typed errors (pure)', () => {
  it('8. ConflictError status 409 + toResponse echoes current_state', () => {
    const state = { id: 'r1', status: 'paid', version: 2 };
    const e = new ConflictError(state);
    expect(e.status).toBe(409);
    expect(e.toResponse()).toEqual({ current_state: state });
  });
  it('9. NotFound 404, PreconditionRequired 428, Validation 422', () => {
    expect(new NotFoundError().status).toBe(404);
    expect(new PreconditionRequiredError().status).toBe(428);
    expect(new ValidationError('bad').status).toBe(422);
  });
});

// ---------------------------------------------------------------------------
// C–G. compoundGuardUpdate — real Postgres tx
// ---------------------------------------------------------------------------

const hasDb = Boolean(env.DATABASE_URL);

// Throwaway guarded table mirroring monthly_entries' guarded columns.
const guardTest = pgTable('guard_test', {
  id: text('id').primaryKey(),
  status: text('status').notNull(),
  version: integer('version').notNull().default(1),
  updatedAt: text('updated_at'),
  updatedBy: text('updated_by'),
});

describe.skipIf(!hasDb)('compoundGuardUpdate (real tx)', () => {
  const db = drizzle(env.DATABASE_URL);

  beforeAll(async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS guard_test (
        id text PRIMARY KEY,
        status text NOT NULL,
        version integer NOT NULL DEFAULT 1,
        updated_at timestamptz,
        updated_by text
      )`);
  });

  afterAll(async () => {
    await db.execute(sql`DROP TABLE IF EXISTS guard_test`);
  });

  beforeEach(async () => {
    await db.execute(sql`TRUNCATE guard_test`);
  });

  async function seed(id: string, status: string, version: number) {
    await db.execute(
      sql`INSERT INTO guard_test (id, status, version) VALUES (${id}, ${status}, ${version})`
    );
  }

  async function readRow(id: string) {
    const r = await db.execute(sql`SELECT * FROM guard_test WHERE id = ${id}`);
    return (r as unknown as Array<Record<string, unknown>>)[0];
  }

  it('10. happy path: version+1, status set, updated_by stamped, row returned', async () => {
    await seed('r1', 'pending', 1);
    const row = await compoundGuardUpdate(
      db,
      guardTest,
      {
        id: 'r1',
        expectedFrom: 'pending',
        expectedVersion: 1,
        statusColumn: guardTest.status,
        set: { status: 'submitted' },
      },
      'user-7'
    );
    expect(row.version).toBe(2);
    expect(row.status).toBe('submitted');
    expect(row.updatedBy).toBe('user-7');
    expect(row.updatedAt).toBeTruthy();
  });

  it('12. version mismatch → 409 with real current_state (no-op write)', async () => {
    await seed('r1', 'pending', 2);
    let caught: unknown;
    try {
      await compoundGuardUpdate(
        db,
        guardTest,
        {
          id: 'r1',
          expectedFrom: 'pending',
          expectedVersion: 1,
          statusColumn: guardTest.status,
          set: { status: 'submitted' },
        },
        'user-7'
      );
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ConflictError);
    const cs = (caught as ConflictError).toResponse().current_state as Record<string, unknown>;
    expect(cs.version).toBe(2);
    // 13. row unchanged (no-op)
    const after = await readRow('r1');
    expect(after.version).toBe(2);
    expect(after.status).toBe('pending');
  });

  it('14. status mismatch → 409 with current_state.status (row unchanged)', async () => {
    await seed('r1', 'paid', 1);
    let caught: unknown;
    try {
      await compoundGuardUpdate(
        db,
        guardTest,
        {
          id: 'r1',
          expectedFrom: 'pending',
          expectedVersion: 1,
          statusColumn: guardTest.status,
          set: { status: 'submitted' },
        },
        'user-7'
      );
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ConflictError);
    const cs = (caught as ConflictError).toResponse().current_state as Record<string, unknown>;
    expect(cs.status).toBe('paid');
    const after = await readRow('r1');
    expect(after.status).toBe('paid');
  });

  it('15. missing row → NotFoundError (404), not Conflict', async () => {
    let caught: unknown;
    try {
      await compoundGuardUpdate(
        db,
        guardTest,
        {
          id: 'nope',
          expectedFrom: 'pending',
          expectedVersion: 1,
          statusColumn: guardTest.status,
          set: { status: 'submitted' },
        },
        'user-7'
      );
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(NotFoundError);
  });

  it('16. concurrent same-version updates → exactly one wins (version→2, never 3)', async () => {
    await seed('r1', 'pending', 1);
    const dbB = drizzle(env.DATABASE_URL);
    const attempt = (handle: typeof db) =>
      compoundGuardUpdate(
        handle,
        guardTest,
        {
          id: 'r1',
          expectedFrom: 'pending',
          expectedVersion: 1,
          statusColumn: guardTest.status,
          set: { status: 'submitted' },
        },
        'user-7'
      ).then(
        () => 'ok' as const,
        (e) => e
      );
    const [a, b] = await Promise.all([attempt(db), attempt(dbB)]);
    const results = [a, b];
    const oks = results.filter((r) => r === 'ok');
    const conflicts = results.filter((r) => r instanceof ConflictError);
    expect(oks.length).toBe(1);
    expect(conflicts.length).toBe(1);
    const after = await readRow('r1');
    expect(after.version).toBe(2); // never 3
  });

  it('17. composes inside an external tx; throwing rolls back the increment', async () => {
    await seed('r1', 'pending', 1);
    let threw = false;
    try {
      await db.transaction(async (tx) => {
        await compoundGuardUpdate(
          tx,
          guardTest,
          {
            id: 'r1',
            expectedFrom: 'pending',
            expectedVersion: 1,
            statusColumn: guardTest.status,
            set: { status: 'submitted' },
          },
          'user-7'
        );
        throw new Error('rollback sentinel');
      });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    const after = await readRow('r1');
    expect(after.version).toBe(1); // increment rolled back
    expect(after.status).toBe('pending');
  });
});
