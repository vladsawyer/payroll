import { afterAll, describe, expect, test } from 'bun:test';
import {
  hasDb,
  makeDb,
  seedContractor,
  seedDeveloper,
  seedPerformer,
  sqlStateOf,
  uid,
} from './int-helpers';

const d = describe.if(hasDb);
const db = hasDb ? makeDb() : null;
afterAll(async () => {
  await db?.end();
});

d('performers / contractors constraints (live Postgres)', () => {
  // 11 — INV-13 XOR CHECK
  test('INV-13 XOR CHECK (RU/US valid; mismatch rejected)', async () => {
    // RU valid
    await db!`INSERT INTO contractors (id, jurisdiction, company_name, created_at, updated_at)
              VALUES (${uid()}, 'RU', 'OOO', now(), now())`;
    // US valid
    await db!`INSERT INTO contractors (id, jurisdiction, us_company_name, created_at, updated_at)
              VALUES (${uid()}, 'US', 'US Inc', now(), now())`;
    // RU with us_company_name set -> violation
    const a = await sqlStateOf(
      () =>
        db!`INSERT INTO contractors (id, jurisdiction, company_name, us_company_name, created_at, updated_at)
            VALUES (${uid()}, 'RU', 'OOO', 'US Inc', now(), now())`
    );
    expect(a).toBe('23514');
    // US with company_name set -> violation
    const b = await sqlStateOf(
      () =>
        db!`INSERT INTO contractors (id, jurisdiction, company_name, us_company_name, created_at, updated_at)
            VALUES (${uid()}, 'US', 'OOO', 'US Inc', now(), now())`
    );
    expect(b).toBe('23514');
  });

  // 12 — INV-6 UNIQUE
  test('INV-6 UNIQUE(performer_id, contractor_id, jurisdiction)', async () => {
    const perf = await seedPerformer(db!);
    const con = await seedContractor(db!, 'RU');
    await db!`INSERT INTO performer_contracts (id, performer_id, jurisdiction, contractor_id, contract_exists)
              VALUES (${uid()}, ${perf}, 'RU', ${con}, true)`;
    const dup = await sqlStateOf(
      () =>
        db!`INSERT INTO performer_contracts (id, performer_id, jurisdiction, contractor_id, contract_exists)
            VALUES (${uid()}, ${perf}, 'RU', ${con}, true)`
    );
    expect(dup).toBe('23505');
    // same pair, different jurisdiction -> ok
    await db!`INSERT INTO performer_contracts (id, performer_id, jurisdiction, contractor_id, contract_exists)
              VALUES (${uid()}, ${perf}, 'US', ${con}, true)`;
    expect(true).toBe(true);
  });

  // 13 — FK RESTRICT / CASCADE
  test('performer_contracts FK RESTRICT on contractor; cascade from performer', async () => {
    const perf = await seedPerformer(db!);
    const con = await seedContractor(db!, 'RU');
    await db!`INSERT INTO performer_contracts (id, performer_id, jurisdiction, contractor_id, contract_exists)
              VALUES (${uid()}, ${perf}, 'RU', ${con}, true)`;
    const restrict = await sqlStateOf(() => db!`DELETE FROM contractors WHERE id=${con}`);
    expect(restrict).toBe('23503');
    // deleting the performer cascades its contracts
    await db!`DELETE FROM performers WHERE id=${perf}`;
    const left =
      await db!`SELECT count(*)::int n FROM performer_contracts WHERE performer_id=${perf}`;
    expect(left[0].n).toBe(0);
  });

  // 14 — pg_trgm GIN search
  test('pg_trgm GIN similarity search on developers.name', async () => {
    await seedDeveloper(db!, 'Ivan Petrov');
    await seedDeveloper(db!, 'Petr Ivanov');
    await seedDeveloper(db!, 'Sergey Smirnov');
    const rows = await db!`SELECT name FROM developers WHERE name % 'Petrov' ORDER BY name`;
    const names = rows.map((r: { name: string }) => r.name);
    expect(names).toContain('Ivan Petrov');
  });

  // 15 — both-block performer valid (FACT-013)
  test('performer with BOTH RU and US org_form blocks is storable', async () => {
    const id = uid();
    await db!`INSERT INTO performers (id, org_form, us_org_form, edo_enabled, version, created_at, updated_at)
              VALUES (${id}, 'ИП', 'LLC', false, 1, now(), now())`;
    const row = await db!`SELECT org_form, us_org_form FROM performers WHERE id=${id}`;
    expect(row[0].org_form).toBe('ИП');
    expect(row[0].us_org_form).toBe('LLC');
  });
});
