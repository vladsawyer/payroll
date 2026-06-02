import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { contractors, user } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { createContractor, getContractor } from '../contractors';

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

describe('createContractor per jurisdiction (payroll-34e C)', () => {
  test('RU → company_name set, ALL us_* columns null (C8)', async () => {
    const c = await createContractor(
      { jurisdiction: 'RU', orgForm: 'ООО', companyName: 'ООО Ромашка', ruPhone: '+7' },
      userId
    );
    reg.push(c.id);
    const [row] = await db.select().from(contractors).where(eq(contractors.id, c.id));
    expect(row.companyName).toBe('ООО Ромашка');
    expect(row.usCompanyName).toBeNull();
    expect(row.usOrgForm).toBeNull();
    expect(row.usSwift).toBeNull();
    expect(row.updatedBy).toBe(userId);
  });

  test('US → us_company_name set, ALL ru_* columns null (C9)', async () => {
    const c = await createContractor(
      { jurisdiction: 'US', usOrgForm: 'LLC', usCompanyName: 'Acme LLC' },
      userId
    );
    reg.push(c.id);
    const [row] = await db.select().from(contractors).where(eq(contractors.id, c.id));
    expect(row.usCompanyName).toBe('Acme LLC');
    expect(row.companyName).toBeNull();
    expect(row.orgForm).toBeNull();
    expect(row.ruBankAccount).toBeNull();
  });

  test('getContractor returns the row with a computed displayName (C10)', async () => {
    const c = await createContractor(
      { jurisdiction: 'RU', orgForm: 'ООО', companyName: 'ООО Альфа' },
      userId
    );
    reg.push(c.id);
    const got = await getContractor(c.id);
    expect(got?.displayName).toBe('ООО Альфа');
  });
});
