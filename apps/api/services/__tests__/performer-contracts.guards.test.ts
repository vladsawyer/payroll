import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { contractors, performerContracts, performers, user } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { ValidationError } from '../../lib/errors';
import { createContractor } from '../contractors';
import {
  createContract,
  deleteContract,
  listContractsForPerformer,
  splitContractGateSatisfied,
  updateContract,
} from '../performer-contracts';

const reg = {
  performerContracts: [] as string[],
  contractors: [] as string[],
  performers: [] as string[],
  users: [] as string[],
};
let userId: string;
let performerId: string;
let performerId2: string;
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
  performerId2 = crypto.randomUUID();
  await db.insert(performers).values([{ id: performerId }, { id: performerId2 }]);
  reg.performers.push(performerId, performerId2);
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

async function mk(contractorId: string, jurisdiction: 'RU' | 'US', contractExists = false) {
  const row = await createContract(
    performerId,
    { contractorId, jurisdiction, contractExists },
    userId
  );
  reg.performerContracts.push(row.id);
  return row;
}

describe('jurisdiction-consistency guard (payroll-1ho B, UR-10)', () => {
  test('RU contract + US contractor → 422, no row (B4)', async () => {
    await expect(
      createContract(performerId, { contractorId: usContractor, jurisdiction: 'RU' }, userId)
    ).rejects.toBeInstanceOf(ValidationError);
    const rows = await listContractsForPerformer(performerId);
    expect(rows.length).toBe(0);
  });

  test('US contract + RU contractor → 422 (B5)', async () => {
    await expect(
      createContract(performerId, { contractorId: ruContractor, jurisdiction: 'US' }, userId)
    ).rejects.toBeInstanceOf(ValidationError);
  });

  test('update to a mismatched contractor → 422; original unchanged (B6)', async () => {
    const row = await mk(ruContractor, 'RU');
    await expect(
      updateContract(row.id, { contractorId: usContractor }, userId)
    ).rejects.toBeInstanceOf(ValidationError);
    const [persisted] = await db
      .select()
      .from(performerContracts)
      .where(eq(performerContracts.id, row.id));
    expect(persisted.contractorId).toBe(ruContractor);
  });
});

describe('UNIQUE constraint (payroll-1ho C, INV-6)', () => {
  test('duplicate (performer, contractor, jurisdiction) → 422 mapped message (C8)', async () => {
    await mk(ruContractor, 'RU');
    await expect(
      createContract(performerId, { contractorId: ruContractor, jurisdiction: 'RU' }, userId)
    ).rejects.toThrow('договор для этой пары уже существует');
  });

  test('same pair, different jurisdiction → allowed; different performer → allowed (C9)', async () => {
    // RU contract for RU contractor, then a US contract on the same performer needs a US contractor.
    await mk(ruContractor, 'RU');
    const usRow = await createContract(
      performerId,
      { contractorId: usContractor, jurisdiction: 'US' },
      userId
    );
    reg.performerContracts.push(usRow.id);
    // Different performer + same RU contractor + RU jurisdiction → allowed.
    const otherRow = await createContract(
      performerId2,
      { contractorId: ruContractor, jurisdiction: 'RU' },
      userId
    );
    reg.performerContracts.push(otherRow.id);
    expect(otherRow.performerId).toBe(performerId2);
  });
});

describe('list with soft-deleted contractor (payroll-1ho D11)', () => {
  test('a contract whose contractor is soft-deleted still lists with [Отключён]', async () => {
    const row = await mk(ruContractor, 'RU');
    // Soft-delete the contractor directly (the service guard would 422 because a
    // contract references it; this asserts the suffix surfacing on the join).
    await db
      .update(contractors)
      .set({ deletedAt: new Date() })
      .where(eq(contractors.id, ruContractor));
    const rows = await listContractsForPerformer(performerId);
    expect(rows.find((r) => r.id === row.id)?.displayName).toContain('[Отключён]');
  });
});

describe('delete (hard) (payroll-1ho E)', () => {
  test('deleteContract removes the row (E12)', async () => {
    const row = await mk(ruContractor, 'RU');
    await deleteContract(row.id);
    const rows = await listContractsForPerformer(performerId);
    expect(rows.find((r) => r.id === row.id)).toBeUndefined();
  });

  test('delete succeeds even when contract_exists=true (E13)', async () => {
    const row = await mk(ruContractor, 'RU', true);
    await deleteContract(row.id);
    const [persisted] = await db
      .select()
      .from(performerContracts)
      .where(eq(performerContracts.id, row.id));
    expect(persisted).toBeUndefined();
  });
});

describe('INV-12 gate predicate (payroll-1ho F14, documentation/contract test)', () => {
  test('predicate true only for a triple with contract_exists=true', async () => {
    await mk(ruContractor, 'RU', true);
    // matching triple with contract_exists=true → true
    expect(await splitContractGateSatisfied(performerId, ruContractor, 'RU')).toBe(true);
    // a triple whose row has contract_exists=false → false
    const usRow = await createContract(
      performerId,
      { contractorId: usContractor, jurisdiction: 'US', contractExists: false },
      userId
    );
    reg.performerContracts.push(usRow.id);
    expect(await splitContractGateSatisfied(performerId, usContractor, 'US')).toBe(false);
    // absent triple → false
    expect(await splitContractGateSatisfied(performerId2, ruContractor, 'RU')).toBe(false);
  });
});
