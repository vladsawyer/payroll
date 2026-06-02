import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { contractors, performerContracts, performers, user } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { createContractor } from '../contractors';
import { createContract, listContractsForPerformer } from '../performer-contracts';

const reg = {
  performerContracts: [] as string[],
  contractors: [] as string[],
  performers: [] as string[],
  users: [] as string[],
};
let userId: string;
let performerId: string;
let ruContractor: string;
let usContractor: string;

beforeEach(async () => {
  userId = crypto.randomUUID();
  await db.insert(user).values({
    id: userId,
    name: 'Doc',
    email: `${userId}@ex.test`,
    emailVerified: false,
    role: 'docrole',
  });
  reg.users.push(userId);
  performerId = crypto.randomUUID();
  await db.insert(performers).values({ id: performerId });
  reg.performers.push(performerId);
  const ru = await createContractor(
    { jurisdiction: 'RU', orgForm: 'ООО', companyName: 'ООО RU' },
    userId
  );
  reg.contractors.push(ru.id);
  ruContractor = ru.id;
  const us = await createContractor(
    { jurisdiction: 'US', usOrgForm: 'LLC', usCompanyName: 'US LLC' },
    userId
  );
  reg.contractors.push(us.id);
  usContractor = us.id;
});

afterEach(async () => {
  if (reg.performerContracts.length)
    await db
      .delete(performerContracts)
      .where(inArray(performerContracts.id, reg.performerContracts.splice(0)));
  if (reg.contractors.length)
    await db.delete(contractors).where(inArray(contractors.id, reg.contractors.splice(0)));
  if (reg.performers.length)
    await db.delete(performers).where(inArray(performers.id, reg.performers.splice(0)));
  if (reg.users.length) await db.delete(user).where(inArray(user.id, reg.users.splice(0)));
});

describe('createContract happy path (payroll-1ho A)', () => {
  test('RU contract on RU contractor → inserted, performerId from path (A1)', async () => {
    const row = await createContract(
      performerId,
      {
        contractorId: ruContractor,
        jurisdiction: 'RU',
        contractExists: true,
        template: 'NDA',
        contractDate: '2026-05-01',
      },
      userId
    );
    reg.performerContracts.push(row.id);
    const [persisted] = await db
      .select()
      .from(performerContracts)
      .where(eq(performerContracts.id, row.id));
    expect(persisted.performerId).toBe(performerId);
    expect(persisted.contractExists).toBe(true);
    expect(persisted.jurisdiction).toBe('RU');
  });

  test('US contract on US contractor → succeeds (A2)', async () => {
    const row = await createContract(
      performerId,
      { contractorId: usContractor, jurisdiction: 'US', contractExists: false },
      userId
    );
    reg.performerContracts.push(row.id);
    expect(row.jurisdiction).toBe('US');
  });

  test('contractExists defaults false; template/contractDate null when omitted (A3)', async () => {
    const row = await createContract(
      performerId,
      { contractorId: ruContractor, jurisdiction: 'RU' },
      userId
    );
    reg.performerContracts.push(row.id);
    const [persisted] = await db
      .select()
      .from(performerContracts)
      .where(eq(performerContracts.id, row.id));
    expect(persisted.contractExists).toBe(false);
    expect(persisted.template).toBeNull();
    expect(persisted.contractDate).toBeNull();
  });

  test('listContractsForPerformer returns only that performer rows w/ displayName (D10)', async () => {
    const row = await createContract(
      performerId,
      { contractorId: ruContractor, jurisdiction: 'RU' },
      userId
    );
    reg.performerContracts.push(row.id);
    const rows = await listContractsForPerformer(performerId);
    expect(rows.length).toBe(1);
    expect(rows[0].displayName).toBe('ООО RU');
    expect(rows[0].contractorJurisdiction).toBe('RU');
  });
});
