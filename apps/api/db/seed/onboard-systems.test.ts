import { afterEach, describe, expect, test } from 'bun:test';
import { onboardSystems } from '@payrollinc/database/schema';
import { db } from '../../db';
import { ONBOARD_SYSTEMS, seedOnboardSystems } from './onboard-systems';

/** payroll-i9j TDD section B — Tier-4 seed of the four onboarding systems. */

afterEach(async () => {
  // leave the seeded rows in place (idempotent, shared lookup), but ensure the
  // canonical four exist for downstream tests.
  await seedOnboardSystems();
});

describe('seedOnboardSystems (B4/B5)', () => {
  test('inserts exactly the four systems', async () => {
    await seedOnboardSystems();
    const rows = await db.select().from(onboardSystems);
    const values = rows.map((r) => r.value).sort();
    expect(values).toEqual([...ONBOARD_SYSTEMS].sort());
    expect(values.length).toBe(4);
  });

  test('idempotent: running twice yields exactly four rows, no error', async () => {
    await seedOnboardSystems();
    await seedOnboardSystems();
    const rows = await db.select().from(onboardSystems);
    expect(rows.length).toBe(4);
  });
});
