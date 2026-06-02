import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { contractors, user } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { ValidationError } from '../../lib/errors';
import {
  createContractor,
  createContractorRaw,
  updateContractorRaw,
} from '../contractors';

const reg: string[] = [];
let userId: string;

beforeEach(async () => {
  userId = crypto.randomUUID();
  await db.insert(user).values({
    id: userId,
    name: 'Doc',
    email: `${userId}@ex.test`,
    emailVerified: false,
    role: 'docrole',
  });
});

afterEach(async () => {
  if (reg.length) await db.delete(contractors).where(inArray(contractors.id, reg.splice(0)));
  await db.delete(user).where(eq(user.id, userId));
});

describe('CHECK violation → 422 (payroll-34e D, INV-13 backstop)', () => {
  test('INSERT with both name columns trips contractors_jurisdiction_xor → 422 not 500 (D11)', async () => {
    // Bypass Zod via the raw service path: jurisdiction RU but us_company_name set.
    await expect(
      createContractorRaw(
        {
          jurisdiction: 'RU',
          companyName: 'ООО',
          usCompanyName: 'US Inc',
        },
        userId
      )
    ).rejects.toBeInstanceOf(ValidationError);
  });

  test('UPDATE that crosses jurisdiction trips the CHECK → 422 (D12)', async () => {
    const c = await createContractor(
      { jurisdiction: 'RU', orgForm: 'ООО', companyName: 'ООО Ромашка' },
      userId
    );
    reg.push(c.id);
    // Null the active RU name and set the inactive US name → violates the CHECK.
    await expect(
      updateContractorRaw(
        c.id,
        { companyName: null, usCompanyName: 'US Inc' },
        userId
      )
    ).rejects.toBeInstanceOf(ValidationError);
    // Original row unchanged.
    const [row] = await db.select().from(contractors).where(eq(contractors.id, c.id));
    expect(row.companyName).toBe('ООО Ромашка');
  });
});
