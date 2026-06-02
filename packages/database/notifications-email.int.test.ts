import { afterAll, describe, expect, test } from 'bun:test';
import { hasDb, makeDb, uid } from './int-helpers';

const d = describe.if(hasDb);
const db = hasDb ? makeDb() : null;
afterAll(async () => {
  await db?.end();
});

d('notifications email-queue behavior (live Postgres)', () => {
  // 5 — defaults + partial index behavior
  test('defaults applied; partial index exists with WHERE predicate', async () => {
    const id = uid();
    await db!`INSERT INTO notifications (id, type, message, for_role, created_at)
              VALUES (${id}, 'edo_signed', 'hi', 'fd', now())`;
    const row = await db!`SELECT email_status, email_attempts FROM notifications WHERE id=${id}`;
    expect(row[0].email_status).toBe('none');
    expect(row[0].email_attempts).toBe(0);

    const idx = await db!`
      SELECT indexdef FROM pg_indexes
      WHERE schemaname='public' AND tablename='notifications' AND indexname='idx_notif_email_pending'`;
    expect(idx.length).toBe(1);
    expect(idx[0].indexdef.toLowerCase()).toContain('where');

    // an enqueued row is selectable via the worker poll predicate
    const enqId = uid();
    await db!`INSERT INTO notifications (id, type, message, for_role, email_status, email_to, created_at)
              VALUES (${enqId}, 'invite', 'm', 'curator', 'pending', 'a@b.c', now())`;
    const enq =
      await db!`SELECT id FROM notifications WHERE email_status IN ('pending','failed') AND id=${enqId}`;
    expect(enq.length).toBe(1);
    // a 'none' row is excluded from the poll set
    const none =
      await db!`SELECT id FROM notifications WHERE email_status IN ('pending','failed') AND id=${id}`;
    expect(none.length).toBe(0);
  });

  // 6 — single definition, no duplicate email columns in DB
  test('no duplicate email columns in DB (single definition)', async () => {
    const rows = await db!`
      SELECT column_name, count(*)::int n FROM information_schema.columns
      WHERE table_schema='public' AND table_name='notifications'
      GROUP BY column_name HAVING count(*) > 1`;
    expect(rows.length).toBe(0);
    const emailCols = await db!`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='notifications' AND column_name LIKE 'email\\_%'`;
    const names = emailCols.map((r: { column_name: string }) => r.column_name).sort();
    expect(names).toEqual([
      'email_attempts',
      'email_last_error',
      'email_next_attempt_at',
      'email_payload',
      'email_status',
      'email_to',
    ]);
  });
});
