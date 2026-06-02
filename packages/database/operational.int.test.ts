import { afterAll, describe, expect, test } from 'bun:test';
import {
  hasDb,
  makeDb,
  seedAssignment,
  seedClient,
  seedContractor,
  seedDeveloper,
  seedPerformer,
  seedProject,
  seedTeamMember,
  seedUser,
  sqlStateOf,
  uid,
} from './int-helpers';

const d = describe.if(hasDb);
const db = hasDb ? makeDb() : null;
afterAll(async () => {
  await db?.end();
});

async function seedAll() {
  const u = await seedUser(db!);
  const cl = await seedClient(db!, u);
  const p = await seedProject(db!, cl, u);
  const dev = await seedDeveloper(db!);
  const asg = await seedAssignment(db!, p, dev);
  const perf = await seedPerformer(db!);
  const con = await seedContractor(db!, 'RU');
  const tm = await seedTeamMember(db!, p, dev, u);
  return { u, cl, p, dev, asg, perf, con, tm };
}

d('operational constraint behavior (live Postgres)', () => {
  // 16 — INV-1 partial unique
  test('INV-1 partial-unique assignments; re-add after soft-delete', async () => {
    const u = await seedUser(db!);
    const cl = await seedClient(db!, u);
    const p = await seedProject(db!, cl, u);
    const dev = await seedDeveloper(db!);
    await seedAssignment(db!, p, dev, 'Dev');
    const dup = await sqlStateOf(() => seedAssignment(db!, p, dev, 'Dev'));
    expect(dup).toBe('23505');
    // soft-delete the first, then re-add the same triple succeeds
    await db!`UPDATE assignments SET deleted_at=now() WHERE project_id=${p} AND dev_id=${dev} AND role='Dev'`;
    await seedAssignment(db!, p, dev, 'Dev');
    expect(true).toBe(true);
  });

  // 17 — INV-2
  test('INV-2 unique monthly_entries', async () => {
    const { u, dev, asg } = await seedAll();
    await db!`INSERT INTO monthly_entries (id, month, curator_user_id, assignment_id, dev_id, version, created_at, updated_at)
              VALUES (${uid()}, '2026-06-01', ${u}, ${asg}, ${dev}, 1, now(), now())`;
    const dup = await sqlStateOf(
      () =>
        db!`INSERT INTO monthly_entries (id, month, curator_user_id, assignment_id, dev_id, version, created_at, updated_at)
            VALUES (${uid()}, '2026-06-01', ${u}, ${asg}, ${dev}, 1, now(), now())`
    );
    expect(dup).toBe('23505');
  });

  // 18 — INV-3 / INV-4
  test('INV-3 timesheet & INV-4 doc_tasks unique', async () => {
    const { u, p, dev, tm } = await seedAll();
    await db!`INSERT INTO timesheet_entries (id, month, project_id, team_member_id, days, version, created_at, updated_at)
              VALUES (${uid()}, '2026-06-01', ${p}, ${tm}, '{}', 1, now(), now())`;
    const tsDup = await sqlStateOf(
      () =>
        db!`INSERT INTO timesheet_entries (id, month, project_id, team_member_id, days, version, created_at, updated_at)
            VALUES (${uid()}, '2026-06-01', ${p}, ${tm}, '{}', 1, now(), now())`
    );
    expect(tsDup).toBe('23505');

    await db!`INSERT INTO doc_tasks (id, month, curator_user_id, dev_id, version, created_at, updated_at)
              VALUES (${uid()}, '2026-06-01', ${u}, ${dev}, 1, now(), now())`;
    const dtDup = await sqlStateOf(
      () =>
        db!`INSERT INTO doc_tasks (id, month, curator_user_id, dev_id, version, created_at, updated_at)
            VALUES (${uid()}, '2026-06-01', ${u}, ${dev}, 1, now(), now())`
    );
    expect(dtDup).toBe('23505');
  });

  // 19 — monthly_entries.dev_id FK RESTRICT
  test('monthly_entries.dev_id FK RESTRICT', async () => {
    const { u, dev, asg } = await seedAll();
    // non-existent dev_id -> 23503
    const bad = await sqlStateOf(
      () =>
        db!`INSERT INTO monthly_entries (id, month, curator_user_id, assignment_id, dev_id, version, created_at, updated_at)
            VALUES (${uid()}, '2026-07-01', ${u}, ${asg}, 'no-such-dev', 1, now(), now())`
    );
    expect(bad).toBe('23503');
    // a developer referenced by an entry cannot be deleted
    await db!`INSERT INTO monthly_entries (id, month, curator_user_id, assignment_id, dev_id, version, created_at, updated_at)
              VALUES (${uid()}, '2026-07-01', ${u}, ${asg}, ${dev}, 1, now(), now())`;
    const restrict = await sqlStateOf(() => db!`DELETE FROM developers WHERE id=${dev}`);
    expect(restrict).toBe('23503');
  });

  // 20 — reimbursements amount>0 CHECK
  test('reimbursements amount>0 CHECK', async () => {
    const u = await seedUser(db!);
    const zero = await sqlStateOf(
      () =>
        db!`INSERT INTO reimbursements (id, month, curator_user_id, category, amount, currency, status, created_by, created_at, version, updated_at)
            VALUES (${uid()}, '2026-06-01', ${u}, 'food', '0', 'RUB', 'pending', ${u}, now(), 1, now())`
    );
    expect(zero).toBe('23514');
    await db!`INSERT INTO reimbursements (id, month, curator_user_id, category, amount, currency, status, created_by, created_at, version, updated_at)
              VALUES (${uid()}, '2026-06-01', ${u}, 'food', '0.01', 'RUB', 'pending', ${u}, now(), 1, now())`;
    expect(true).toBe(true);
  });

  // 21 — enum rejects out-of-set values at DB layer
  test('enums reject out-of-set (no deferred split, no ready reimb)', async () => {
    const { u, dev, con, perf } = await seedAll();
    const splitDeferred = await sqlStateOf(
      () =>
        db!`INSERT INTO payment_splits (id, month, dev_id, contractor_id, performer_id, amount, currency, status, version, created_at, updated_at)
            VALUES (${uid()}, '2026-06-01', ${dev}, ${con}, ${perf}, '10', 'RUB', 'deferred', 1, now(), now())`
    );
    expect(splitDeferred).toBe('22P02');
    const reimbReady = await sqlStateOf(
      () =>
        db!`INSERT INTO reimbursements (id, month, curator_user_id, category, amount, currency, status, created_by, created_at, version, updated_at)
            VALUES (${uid()}, '2026-06-01', ${u}, 'food', '1', 'RUB', 'ready', ${u}, now(), 1, now())`
    );
    expect(reimbReady).toBe('22P02');
  });

  // 22 — version default
  test('version defaults to 1', async () => {
    const { u, dev, asg, con, perf } = await seedAll();
    const meId = uid();
    await db!`INSERT INTO monthly_entries (id, month, curator_user_id, assignment_id, dev_id, created_at, updated_at)
              VALUES (${meId}, '2026-08-01', ${u}, ${asg}, ${dev}, now(), now())`;
    const me = await db!`SELECT version FROM monthly_entries WHERE id=${meId}`;
    expect(me[0].version).toBe(1);
    const psId = uid();
    await db!`INSERT INTO payment_splits (id, month, dev_id, contractor_id, performer_id, amount, currency, created_at, updated_at)
              VALUES (${psId}, '2026-08-01', ${dev}, ${con}, ${perf}, '10', 'RUB', now(), now())`;
    const ps = await db!`SELECT version, status FROM payment_splits WHERE id=${psId}`;
    expect(ps[0].version).toBe(1);
    expect(ps[0].status).toBe('not_ready');
  });

  // payment_splits NOT NULL routing (G-09)
  test('payment_splits contractor/performer NOT NULL (G-09)', async () => {
    const { dev, con } = await seedAll();
    const missingPerf = await sqlStateOf(
      () =>
        db!`INSERT INTO payment_splits (id, month, dev_id, contractor_id, amount, currency, created_at, updated_at)
            VALUES (${uid()}, '2026-06-01', ${dev}, ${con}, '10', 'RUB', now(), now())`
    );
    expect(missingPerf).toBe('23502');
  });
});
