import { afterAll, describe, expect, test } from 'bun:test';
import {
  hasDb,
  makeDb,
  seedClient,
  seedDeveloper,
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

d('user-hierarchy constraint behavior (live Postgres)', () => {
  // 13
  test('schema present: all hierarchy tables + extended user exist', async () => {
    const tables = [
      'user',
      'clients',
      'client_roles',
      'projects',
      'project_team_members',
      'project_team_rate_history',
      'project_team_system_access',
      'project_team_notes',
      'project_team_events',
    ];
    const rows = await db!`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema='public' AND table_name IN ${db!(tables)}`;
    expect(rows.length).toBe(9);
    const userCols = ['role', 'banned', 'ban_reason', 'ban_expires', 'deleted_at'];
    const cols = await db!`SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='user' AND column_name IN ${db!(userCols)}`;
    expect(cols.length).toBe(5);
  });

  // 14 — INV-5
  test('INV-5 UNIQUE(client_id, role_name) enforced', async () => {
    const u = await seedUser(db!);
    const c = await seedClient(db!, u);
    await db!`INSERT INTO client_roles (id, client_id, role_name, rate_type, rate, currency, created_at, updated_at)
              VALUES (${uid()}, ${c}, 'Dev', 'monthly', '10.0000', 'RUB', now(), now())`;
    const code = await sqlStateOf(
      () =>
        db!`INSERT INTO client_roles (id, client_id, role_name, rate_type, rate, currency, created_at, updated_at)
            VALUES (${uid()}, ${c}, 'Dev', 'monthly', '20.0000', 'RUB', now(), now())`
    );
    expect(code).toBe('23505');
    // same role_name under a different client succeeds
    const c2 = await seedClient(db!, u);
    await db!`INSERT INTO client_roles (id, client_id, role_name, rate_type, rate, currency, created_at, updated_at)
              VALUES (${uid()}, ${c2}, 'Dev', 'monthly', '10.0000', 'RUB', now(), now())`;
    expect(true).toBe(true);
  });

  // 15 — INV-8 partial unique
  test('INV-8 partial-unique system_access re-grant after revoke', async () => {
    const u = await seedUser(db!);
    const cl = await seedClient(db!, u);
    const p = await seedProject(db!, cl, u);
    const dev = await seedDeveloper(db!);
    const m = await seedTeamMember(db!, p, dev, u);
    await db!`INSERT INTO project_team_system_access (id, member_id, system, granted_date)
              VALUES (${uid()}, ${m}, 'Jira', '2026-06-01')`;
    const dup = await sqlStateOf(
      () =>
        db!`INSERT INTO project_team_system_access (id, member_id, system, granted_date)
            VALUES (${uid()}, ${m}, 'Jira', '2026-06-02')`
    );
    expect(dup).toBe('23505');
    // revoke first, then a new active grant succeeds
    await db!`UPDATE project_team_system_access SET revoked_date='2026-06-10' WHERE member_id=${m} AND system='Jira'`;
    await db!`INSERT INTO project_team_system_access (id, member_id, system, granted_date)
              VALUES (${uid()}, ${m}, 'Jira', '2026-06-11')`;
    expect(true).toBe(true);
  });

  // 16 — INV-36 RESTRICT on curator delete
  test('INV-36 RESTRICT: curator referenced by clients cannot be deleted', async () => {
    const u = await seedUser(db!);
    const c = await seedClient(db!, u);
    const code = await sqlStateOf(() => db!`DELETE FROM "user" WHERE id=${u}`);
    expect(code).toBe('23503');
    // after removing the child, the user can be deleted
    await db!`DELETE FROM clients WHERE id=${c}`;
    await db!`DELETE FROM "user" WHERE id=${u}`;
    expect(true).toBe(true);
  });

  // 17 — cascade on history child
  test('member -> child cascade delete', async () => {
    const u = await seedUser(db!);
    const cl = await seedClient(db!, u);
    const p = await seedProject(db!, cl, u);
    const dev = await seedDeveloper(db!);
    const m = await seedTeamMember(db!, p, dev, u);
    await db!`INSERT INTO project_team_notes (id, member_id, date, text, created_at, created_by)
              VALUES (${uid()}, ${m}, '2026-06-01', 'note', now(), ${u})`;
    await db!`INSERT INTO project_team_events (id, member_id, date, event_type, created_at)
              VALUES (${uid()}, ${m}, '2026-06-01', 'onboard', now())`;
    await db!`DELETE FROM project_team_members WHERE id=${m}`;
    const notes = await db!`SELECT count(*)::int n FROM project_team_notes WHERE member_id=${m}`;
    const events = await db!`SELECT count(*)::int n FROM project_team_events WHERE member_id=${m}`;
    expect(notes[0].n).toBe(0);
    expect(events[0].n).toBe(0);
  });
});
