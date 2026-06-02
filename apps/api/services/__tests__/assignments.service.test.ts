import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  assignmentRateHistory,
  assignments,
  clientRoles,
  clients,
  developers,
  performers,
  projects,
  projectTeamMembers,
  user,
} from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { type ServiceError, ValidationError } from '../../lib/errors';
import {
  createAssignment,
  duplicateAssignmentMessage,
  ensureAssignmentForMember,
  getAssignment,
  listAssignments,
  softDeleteAssignment,
  updateAssignment,
  updateAssignmentRate,
} from '../assignments';
import { getEffectiveAssignmentRate } from '../effective-rate';

/**
 * payroll-tx7 TDD — assignments CRUD + auto-create (G-12) + rate-history seed.
 * DB-backed against the real partial-unique index (INV-1) and the audit/soft-
 * delete helpers; a per-test registry is cleaned in afterEach.
 */

const reg = {
  arh: [] as string[],
  assignments: [] as string[],
  members: [] as string[],
  roles: [] as string[],
  performers: [] as string[],
  projects: [] as string[],
  clients: [] as string[],
  developers: [] as string[],
  users: [] as string[],
};

let userId: string;

beforeEach(async () => {
  userId = crypto.randomUUID();
  await db.insert(user).values({
    id: userId,
    name: 'Curator',
    email: `${userId}@ex.test`,
    emailVerified: false,
    role: 'curator',
  });
  reg.users.push(userId);
});

afterEach(async () => {
  if (reg.arh.length)
    await db
      .delete(assignmentRateHistory)
      .where(inArray(assignmentRateHistory.id, reg.arh.splice(0)));
  if (reg.assignments.length)
    await db.delete(assignments).where(inArray(assignments.id, reg.assignments.splice(0)));
  if (reg.members.length)
    await db
      .delete(projectTeamMembers)
      .where(inArray(projectTeamMembers.id, reg.members.splice(0)));
  if (reg.roles.length)
    await db.delete(clientRoles).where(inArray(clientRoles.id, reg.roles.splice(0)));
  if (reg.performers.length)
    await db.delete(performers).where(inArray(performers.id, reg.performers.splice(0)));
  if (reg.projects.length)
    await db.delete(projects).where(inArray(projects.id, reg.projects.splice(0)));
  if (reg.clients.length)
    await db.delete(clients).where(inArray(clients.id, reg.clients.splice(0)));
  if (reg.developers.length)
    await db.delete(developers).where(inArray(developers.id, reg.developers.splice(0)));
  if (reg.users.length) await db.delete(user).where(inArray(user.id, reg.users.splice(0)));
});

async function seedClient(opts: { defaultCurrency?: string | null } = {}): Promise<string> {
  const cid = crypto.randomUUID();
  await db.insert(clients).values({
    id: cid,
    name: 'C',
    curatorUserId: userId,
    defaultCurrency: opts.defaultCurrency ?? null,
    updatedBy: userId,
  });
  reg.clients.push(cid);
  return cid;
}

async function seedProject(clientId?: string): Promise<string> {
  const cid = clientId ?? (await seedClient());
  const pid = crypto.randomUUID();
  await db
    .insert(projects)
    .values({ id: pid, clientId: cid, curatorUserId: userId, name: 'P', updatedBy: userId });
  reg.projects.push(pid);
  return pid;
}

async function seedDev(name = 'D'): Promise<string> {
  const did = crypto.randomUUID();
  await db.insert(developers).values({ id: did, name, updatedBy: userId });
  reg.developers.push(did);
  return did;
}

async function seedPerformer(devId: string): Promise<string> {
  const pid = crypto.randomUUID();
  await db.insert(performers).values({ id: pid, devId, updatedBy: userId });
  reg.performers.push(pid);
  return pid;
}

async function seedClientRole(clientId: string, roleName: string): Promise<string> {
  const rid = crypto.randomUUID();
  await db.insert(clientRoles).values({
    id: rid,
    clientId,
    roleName,
    rateType: 'monthly',
    rate: '100',
    currency: 'USD',
    updatedBy: userId,
  });
  reg.roles.push(rid);
  return rid;
}

async function seedMember(extra: {
  projectId: string;
  devId: string;
  clientRoleId?: string | null;
  performerId?: string | null;
}): Promise<typeof projectTeamMembers.$inferSelect> {
  const mid = crypto.randomUUID();
  const [row] = await db
    .insert(projectTeamMembers)
    .values({
      id: mid,
      projectId: extra.projectId,
      devId: extra.devId,
      clientRoleId: extra.clientRoleId ?? null,
      performerId: extra.performerId ?? null,
      curatorUserId: userId,
      startDate: '2026-01-01',
      rate: '100',
      rateType: 'monthly',
      rateCurrency: 'USD',
      rateEffectiveFrom: '2026-01-01',
      updatedBy: userId,
    })
    .returning();
  reg.members.push(mid);
  return row;
}

async function createFx(
  extra: Partial<Parameters<typeof createAssignment>[0]> = {}
): Promise<Awaited<ReturnType<typeof createAssignment>>> {
  const devId = extra.dev_id ?? (await seedDev());
  const projectId = extra.project_id ?? (await seedProject());
  const a = await createAssignment(
    {
      dev_id: devId,
      project_id: projectId,
      role: 'Backend',
      rate_type: 'monthly',
      rate: '1000',
      rate_currency: 'USD',
      payout_currency: 'USD',
      ...extra,
    },
    userId
  );
  reg.assignments.push(a.id);
  return a;
}

async function historyFor(assignmentId: string) {
  const rows = await db
    .select()
    .from(assignmentRateHistory)
    .where(eq(assignmentRateHistory.assignmentId, assignmentId));
  for (const r of rows) if (!reg.arh.includes(r.id)) reg.arh.push(r.id);
  return rows;
}

/** A fixed member-rate resolver injected into ensureAssignmentForMember. */
function fakeMemberRate(rate: string, rateType: 'daily' | 'hourly' | 'monthly', cur = 'USD') {
  // biome-ignore lint/suspicious/noExplicitAny: minimal stub of the RateHistoryRow shape
  return async (): Promise<any> => ({
    rate,
    rateType,
    rateCurrency: cur,
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
  });
}

/* ====================================================================
 * INV-1 duplicate / soft-delete
 * ==================================================================== */

describe('INV-1 dup + soft-delete', () => {
  test('1. create succeeds, deleted_at null', async () => {
    const a = await createFx();
    expect(a.deletedAt).toBeNull();
    expect(a.role).toBe('Backend');
  });

  test('2. duplicate active triple → ValidationError 422 (pre-check)', async () => {
    const a = await createFx();
    let err: unknown;
    try {
      await createFx({ dev_id: a.devId, project_id: a.projectId, role: 'Backend' });
    } catch (e) {
      err = e;
    }
    expect((err as ServiceError)?.status).toBe(422);
    expect((err as Error).message).toBe(duplicateAssignmentMessage);
  });

  test('3. race backstop: 23505 from the partial index surfaces as 422', async () => {
    const a = await createFx();
    // Insert a duplicate row directly (bypassing the service pre-check) to force
    // the partial-unique index to raise 23505; the service maps it to 422.
    let err: unknown;
    try {
      await createAssignment(
        {
          dev_id: a.devId,
          project_id: a.projectId,
          role: 'Backend',
          rate_type: 'monthly',
          rate: '5',
          rate_currency: 'USD',
          payout_currency: 'USD',
        },
        userId,
        undefined,
        { skipPreCheck: true }
      );
    } catch (e) {
      err = e;
    }
    expect((err as ServiceError)?.status).toBe(422);
    expect(err).toBeInstanceOf(ValidationError);
  });

  test('4. soft-delete frees the slot → re-create succeeds', async () => {
    const a = await createFx();
    await softDeleteAssignment(a.id, userId);
    const b = await createFx({ dev_id: a.devId, project_id: a.projectId, role: 'Backend' });
    expect(b.id).not.toBe(a.id);
    expect(b.deletedAt).toBeNull();
  });

  test('5. a different role for the same dev+project is NOT a duplicate', async () => {
    const a = await createFx();
    const b = await createFx({ dev_id: a.devId, project_id: a.projectId, role: 'Frontend' });
    expect(b.id).not.toBe(a.id);
  });

  test('6. role change into an occupied triple → 422', async () => {
    const a = await createFx();
    await createFx({ dev_id: a.devId, project_id: a.projectId, role: 'Frontend' });
    let err: unknown;
    try {
      // change the Frontend assignment's role to Backend (already taken)
      const fe = (await listAssignments({ devId: a.devId, projectId: a.projectId })).find(
        (x) => x.role === 'Frontend'
      )!;
      await updateAssignment(fe.id, { role: 'Backend' }, userId);
    } catch (e) {
      err = e;
    }
    expect((err as ServiceError)?.status).toBe(422);
  });
});

/* ====================================================================
 * History seed / append (UR-13)
 * ==================================================================== */

describe('history seed / append', () => {
  test('7. create seeds exactly one history row; resolver returns it', async () => {
    const a = await createFx({ rate: '1234.5600', rate_currency: 'EUR' });
    const hist = await historyFor(a.id);
    expect(hist.length).toBe(1);
    const month = new Date().toISOString().slice(0, 7);
    expect(hist[0].effectiveFrom).toBe(`${month}-01`);
    expect(hist[0].rate).toBe('1234.5600');
    expect(hist[0].rateCurrency).toBe('EUR');

    const eff = await getEffectiveAssignmentRate(a.id, month);
    expect(eff?.rate).toBe('1234.5600');
  });

  test('8. updateAssignmentRate appends a row (1→2); prior row unchanged', async () => {
    const a = await createFx({ rate: '1000.0000' });
    const before = await historyFor(a.id);
    expect(before.length).toBe(1);
    const priorFrom = before[0].effectiveFrom;

    const updated = await updateAssignmentRate(
      a.id,
      { rate: '2000.0000', rate_currency: 'USD', effective_from: '2026-09-01' },
      userId
    );
    expect(updated.rate).toBe('2000.0000');

    const after = await historyFor(a.id);
    expect(after.length).toBe(2);
    // prior row still present, unchanged
    const prior = after.find((h) => h.effectiveFrom === priorFrom);
    expect(prior?.rate).toBe('1000.0000');
  });

  test('9. resolver reads the appended history per month', async () => {
    const a = await createFx({ rate: '1000.0000' });
    await updateAssignmentRate(
      a.id,
      { rate: '2000.0000', rate_currency: 'USD', effective_from: '2026-09-01' },
      userId
    );
    await historyFor(a.id);
    expect((await getEffectiveAssignmentRate(a.id, '2026-08'))?.rate).toBe('1000.0000');
    expect((await getEffectiveAssignmentRate(a.id, '2026-09'))?.rate).toBe('2000.0000');
  });
});

/* ====================================================================
 * G-12 auto-create defaults
 * ==================================================================== */

describe('G-12 ensureAssignmentForMember', () => {
  test('10. non-null client_role → role from role_name; sentinelRole false', async () => {
    const cid = await seedClient({ defaultCurrency: 'USD' });
    const pid = await seedProject(cid);
    const dev = await seedDev();
    const roleId = await seedClientRole(cid, 'Senior Dev');
    const member = await seedMember({ projectId: pid, devId: dev, clientRoleId: roleId });

    const res = await db.transaction((tx) =>
      ensureAssignmentForMember(member, '2026-03', userId, tx, {
        getEffectiveMemberRate: fakeMemberRate('500', 'monthly'),
        roleName: 'Senior Dev',
        clientDefaultCurrency: 'USD',
      })
    );
    reg.assignments.push(res.assignment.id);
    await historyFor(res.assignment.id);
    expect(res.assignment.role).toBe('Senior Dev');
    expect(res.sentinelRole).toBe(false);
    expect(res.created).toBe(true);
  });

  test('11. NULL client_role_id → role __synced__; sentinelRole true', async () => {
    const cid = await seedClient({ defaultCurrency: 'USD' });
    const pid = await seedProject(cid);
    const dev = await seedDev();
    const member = await seedMember({ projectId: pid, devId: dev, clientRoleId: null });

    const res = await db.transaction((tx) =>
      ensureAssignmentForMember(member, '2026-03', userId, tx, {
        getEffectiveMemberRate: fakeMemberRate('500', 'monthly'),
        roleName: null,
        clientDefaultCurrency: 'USD',
      })
    );
    reg.assignments.push(res.assignment.id);
    await historyFor(res.assignment.id);
    expect(res.assignment.role).toBe('__synced__');
    expect(res.sentinelRole).toBe(true);
  });

  test('12. contractor_id is ALWAYS null on auto-create', async () => {
    const cid = await seedClient({ defaultCurrency: 'USD' });
    const pid = await seedProject(cid);
    const dev = await seedDev();
    const perf = await seedPerformer(dev);
    const member = await seedMember({
      projectId: pid,
      devId: dev,
      clientRoleId: null,
      performerId: perf,
    });
    const res = await db.transaction((tx) =>
      ensureAssignmentForMember(member, '2026-03', userId, tx, {
        getEffectiveMemberRate: fakeMemberRate('500', 'monthly'),
        roleName: null,
        clientDefaultCurrency: 'USD',
      })
    );
    reg.assignments.push(res.assignment.id);
    await historyFor(res.assignment.id);
    expect(res.assignment.contractorId).toBeNull();
  });

  test('13. performer_id copied through (and null when member has none)', async () => {
    const cid = await seedClient({ defaultCurrency: 'USD' });
    const pid = await seedProject(cid);
    const dev = await seedDev();
    const perf = await seedPerformer(dev);
    const withPerf = await seedMember({ projectId: pid, devId: dev, performerId: perf });
    const r1 = await db.transaction((tx) =>
      ensureAssignmentForMember(withPerf, '2026-03', userId, tx, {
        getEffectiveMemberRate: fakeMemberRate('500', 'monthly'),
        roleName: null,
        clientDefaultCurrency: 'USD',
      })
    );
    reg.assignments.push(r1.assignment.id);
    await historyFor(r1.assignment.id);
    expect(r1.assignment.performerId).toBe(perf);

    const dev2 = await seedDev();
    const noPerf = await seedMember({ projectId: pid, devId: dev2, performerId: null });
    const r2 = await db.transaction((tx) =>
      ensureAssignmentForMember(noPerf, '2026-03', userId, tx, {
        getEffectiveMemberRate: fakeMemberRate('500', 'monthly'),
        roleName: null,
        clientDefaultCurrency: 'USD',
      })
    );
    reg.assignments.push(r2.assignment.id);
    await historyFor(r2.assignment.id);
    expect(r2.assignment.performerId).toBeNull();
  });

  test('14. payout_currency = client.default_currency, else rate_currency', async () => {
    const cid = await seedClient({ defaultCurrency: 'RUB' });
    const pid = await seedProject(cid);
    const dev = await seedDev();
    const member = await seedMember({ projectId: pid, devId: dev });
    const withDefault = await db.transaction((tx) =>
      ensureAssignmentForMember(member, '2026-03', userId, tx, {
        getEffectiveMemberRate: fakeMemberRate('500', 'monthly', 'USD'),
        roleName: null,
        clientDefaultCurrency: 'RUB',
      })
    );
    reg.assignments.push(withDefault.assignment.id);
    await historyFor(withDefault.assignment.id);
    expect(withDefault.assignment.payoutCurrency).toBe('RUB');

    const dev2 = await seedDev();
    const member2 = await seedMember({ projectId: pid, devId: dev2 });
    const noDefault = await db.transaction((tx) =>
      ensureAssignmentForMember(member2, '2026-03', userId, tx, {
        getEffectiveMemberRate: fakeMemberRate('500', 'monthly', 'EUR'),
        roleName: null,
        clientDefaultCurrency: null,
      })
    );
    reg.assignments.push(noDefault.assignment.id);
    await historyFor(noDefault.assignment.id);
    expect(noDefault.assignment.payoutCurrency).toBe('EUR'); // falls back to rate_currency
  });

  test('15. rate_type collapse: daily→monthly, hourly→hourly, monthly→monthly', async () => {
    const cid = await seedClient({ defaultCurrency: 'USD' });
    const pid = await seedProject(cid);
    const cases: Array<['daily' | 'hourly' | 'monthly', 'monthly' | 'hourly']> = [
      ['daily', 'monthly'],
      ['hourly', 'hourly'],
      ['monthly', 'monthly'],
    ];
    for (const [memberType, expected] of cases) {
      const dev = await seedDev();
      const member = await seedMember({ projectId: pid, devId: dev });
      const res = await db.transaction((tx) =>
        ensureAssignmentForMember(member, '2026-03', userId, tx, {
          getEffectiveMemberRate: fakeMemberRate('500', memberType),
          roleName: null,
          clientDefaultCurrency: 'USD',
        })
      );
      reg.assignments.push(res.assignment.id);
      await historyFor(res.assignment.id);
      expect(res.assignment.rateType).toBe(expected);
    }
  });

  test('16. seed rate comes from the injected member-rate resolver', async () => {
    const cid = await seedClient({ defaultCurrency: 'USD' });
    const pid = await seedProject(cid);
    const dev = await seedDev();
    const member = await seedMember({ projectId: pid, devId: dev });
    const res = await db.transaction((tx) =>
      ensureAssignmentForMember(member, '2026-03', userId, tx, {
        getEffectiveMemberRate: fakeMemberRate('777.7700', 'monthly', 'GBP'),
        roleName: null,
        clientDefaultCurrency: null,
      })
    );
    reg.assignments.push(res.assignment.id);
    const hist = await historyFor(res.assignment.id);
    expect(res.assignment.rate).toBe('777.7700');
    expect(res.assignment.rateCurrency).toBe('GBP');
    expect(hist[0].rate).toBe('777.7700');
    expect(hist[0].rateCurrency).toBe('GBP');
  });

  test('17. seeds history at YYYY-MM-01 → resolver returns a row from month one', async () => {
    const cid = await seedClient({ defaultCurrency: 'USD' });
    const pid = await seedProject(cid);
    const dev = await seedDev();
    const member = await seedMember({ projectId: pid, devId: dev });
    const res = await db.transaction((tx) =>
      ensureAssignmentForMember(member, '2026-03', userId, tx, {
        getEffectiveMemberRate: fakeMemberRate('500', 'monthly'),
        roleName: null,
        clientDefaultCurrency: 'USD',
      })
    );
    reg.assignments.push(res.assignment.id);
    const hist = await historyFor(res.assignment.id);
    expect(hist.length).toBe(1);
    expect(hist[0].effectiveFrom).toBe('2026-03-01');
    expect((await getEffectiveAssignmentRate(res.assignment.id, '2026-03'))?.rate).toBe('500.0000');
  });

  test('18. idempotent re-run returns existing assignment, no duplicate', async () => {
    const cid = await seedClient({ defaultCurrency: 'USD' });
    const pid = await seedProject(cid);
    const dev = await seedDev();
    const member = await seedMember({ projectId: pid, devId: dev });
    const deps = {
      getEffectiveMemberRate: fakeMemberRate('500', 'monthly'),
      roleName: null,
      clientDefaultCurrency: 'USD',
    };
    const first = await db.transaction((tx) =>
      ensureAssignmentForMember(member, '2026-03', userId, tx, deps)
    );
    reg.assignments.push(first.assignment.id);
    const second = await db.transaction((tx) =>
      ensureAssignmentForMember(member, '2026-03', userId, tx, deps)
    );
    expect(second.created).toBe(false);
    expect(second.assignment.id).toBe(first.assignment.id);

    const all = await db.select().from(assignments).where(eq(assignments.devId, dev));
    expect(all.length).toBe(1);
    const hist = await historyFor(first.assignment.id);
    expect(hist.length).toBe(1); // no second history row
  });

  test('19. rollback discards the auto-created assignment + history (no orphans)', async () => {
    const cid = await seedClient({ defaultCurrency: 'USD' });
    const pid = await seedProject(cid);
    const dev = await seedDev();
    const member = await seedMember({ projectId: pid, devId: dev });

    let createdId: string | undefined;
    try {
      await db.transaction(async (tx) => {
        const res = await ensureAssignmentForMember(member, '2026-03', userId, tx, {
          getEffectiveMemberRate: fakeMemberRate('500', 'monthly'),
          roleName: null,
          clientDefaultCurrency: 'USD',
        });
        createdId = res.assignment.id;
        throw new Error('force rollback');
      });
    } catch {
      // expected
    }
    expect(createdId).toBeTruthy();
    const found = await db.select().from(assignments).where(eq(assignments.id, createdId!));
    expect(found.length).toBe(0);
    const histFound = await db
      .select()
      .from(assignmentRateHistory)
      .where(eq(assignmentRateHistory.assignmentId, createdId!));
    expect(histFound.length).toBe(0);
  });
});

/* ====================================================================
 * G-09 independence + list/get (G-01)
 * ==================================================================== */

describe('G-09 independence + G-01 list', () => {
  test('20. editing a member does NOT retro-edit an auto-created assignment', async () => {
    const cid = await seedClient({ defaultCurrency: 'USD' });
    const pid = await seedProject(cid);
    const dev = await seedDev();
    const member = await seedMember({ projectId: pid, devId: dev });
    const res = await db.transaction((tx) =>
      ensureAssignmentForMember(member, '2026-03', userId, tx, {
        getEffectiveMemberRate: fakeMemberRate('500.0000', 'monthly'),
        roleName: null,
        clientDefaultCurrency: 'USD',
      })
    );
    reg.assignments.push(res.assignment.id);
    await historyFor(res.assignment.id);

    // mutate the member's rate directly — no trigger/backfill should touch the assignment
    await db
      .update(projectTeamMembers)
      .set({ rate: '9999.0000' })
      .where(eq(projectTeamMembers.id, member.id));

    const [assignmentAfter] = await db
      .select()
      .from(assignments)
      .where(eq(assignments.id, res.assignment.id));
    expect(assignmentAfter.rate).toBe('500.0000'); // unchanged
  });

  test('listAssignments excludes soft-deleted (INV-37) and is unscoped (G-01)', async () => {
    const a = await createFx();
    const del = await createFx({ dev_id: a.devId, project_id: a.projectId, role: 'X' });
    await softDeleteAssignment(del.id, userId);
    const list = await listAssignments({});
    const ids = list.map((x) => x.id);
    expect(ids).toContain(a.id);
    expect(ids).not.toContain(del.id);
  });

  test('getAssignment returns a live row, undefined when soft-deleted', async () => {
    const a = await createFx();
    expect((await getAssignment(a.id))?.id).toBe(a.id);
    await softDeleteAssignment(a.id, userId);
    expect(await getAssignment(a.id)).toBeUndefined();
  });
});
