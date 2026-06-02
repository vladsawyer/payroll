import { clients, developers, projects, reimbursements, user } from '@payrollinc/database/schema';
import { sql } from 'drizzle-orm';
import { db } from '../../db';
import type { UserRole } from '../../lib/rbac';

/**
 * Shared fixtures for the reimbursements service/route tests (payroll-9kq).
 *
 * `truncateReimbursements()` clears reimbursements + the fixture masters in
 * FK-safe order (children → parents); call it in `beforeEach`. Users are NOT
 * truncated (Better-Auth rows) — seed users once via `seedUsers()` in
 * `beforeAll`, and re-seed the master graph each `beforeEach` via
 * `seedMasters(users)` (truncate clears masters but leaves users).
 */

export async function truncateReimbursements(): Promise<void> {
  await db.execute(sql`TRUNCATE TABLE
    reimbursements,
    projects, clients,
    developers
    RESTART IDENTITY CASCADE`);
}

export type ScopeUser = { id: string; role: UserRole };

export interface SeededUsers {
  curatorA: ScopeUser;
  curatorB: ScopeUser;
  fd: ScopeUser;
  cleanup: () => Promise<void>;
}

export interface SeededMasters {
  /** active developer + project (valid FK targets). */
  devId: string;
  projectId: string;
  clientId: string;
  /** soft-deleted developer + project (FK-negative). */
  deletedDevId: string;
  deletedProjectId: string;
  /** a second active project for the project-tab leak test. */
  projectQId: string;
}

export type SeededFixtures = SeededUsers & SeededMasters;

async function mkUser(role: UserRole, name: string): Promise<ScopeUser> {
  const id = crypto.randomUUID();
  await db.insert(user).values({
    id,
    name,
    email: `${id}@ex.test`,
    emailVerified: false,
    role,
  });
  return { id, role };
}

/** Seed two curators + an FD (Better-Auth user rows). */
export async function seedUsers(): Promise<SeededUsers> {
  const curatorA = await mkUser('curator', 'Alice');
  const curatorB = await mkUser('curator', 'Bob');
  const fd = await mkUser('fd', 'Fiona');
  return {
    curatorA,
    curatorB,
    fd,
    cleanup: async () => {
      await db.execute(
        sql`DELETE FROM "user" WHERE id IN (${curatorA.id}, ${curatorB.id}, ${fd.id})`
      );
    },
  };
}

/** Re-seed the master graph (active + soft-deleted dev/project) for the users. */
export async function seedMasters(users: SeededUsers): Promise<SeededMasters> {
  const owner = users.curatorA.id;

  const clientId = crypto.randomUUID();
  await db.insert(clients).values({
    id: clientId,
    name: 'Client',
    curatorUserId: owner,
    updatedBy: owner,
  });

  const projectId = crypto.randomUUID();
  await db
    .insert(projects)
    .values({ id: projectId, clientId, curatorUserId: owner, name: 'ProjectP', updatedBy: owner });

  const projectQId = crypto.randomUUID();
  await db
    .insert(projects)
    .values({ id: projectQId, clientId, curatorUserId: owner, name: 'ProjectQ', updatedBy: owner });

  const deletedProjectId = crypto.randomUUID();
  await db.insert(projects).values({
    id: deletedProjectId,
    clientId,
    curatorUserId: owner,
    name: 'Deleted Project',
    updatedBy: owner,
    deletedAt: new Date(),
  });

  const devId = crypto.randomUUID();
  await db.insert(developers).values({ id: devId, name: 'Dev', updatedBy: owner });

  const deletedDevId = crypto.randomUUID();
  await db
    .insert(developers)
    .values({ id: deletedDevId, name: 'Deleted Dev', updatedBy: owner, deletedAt: new Date() });

  return { devId, projectId, clientId, deletedDevId, deletedProjectId, projectQId };
}

/** One-shot seed (users + masters) for tests that only need a single setup. */
export async function seedFixtures(): Promise<SeededFixtures> {
  const users = await seedUsers();
  const masters = await seedMasters(users);
  return { ...users, ...masters };
}

/** Fast-forward a reimbursement row into any status/version for transition tests. */
export async function seedReimbursement(
  f: SeededFixtures,
  opts: {
    curator?: ScopeUser;
    status?: string;
    version?: number;
    chargeTarget?: 'project' | 'company' | null;
    returnComment?: string | null;
    amount?: string;
    currency?: string;
    category?: string;
    projectId?: string;
    otherText?: string | null;
  } = {}
): Promise<string> {
  const curator = opts.curator ?? f.curatorA;
  const id = crypto.randomUUID();
  await db.insert(reimbursements).values({
    id,
    month: '2026-06-01',
    curatorUserId: curator.id,
    devId: f.devId,
    projectId: opts.projectId ?? f.projectId,
    category: (opts.category ?? 'flight') as 'flight',
    otherText: opts.otherText ?? null,
    amount: opts.amount ?? '100.0000',
    currency: opts.currency ?? 'RUB',
    status: (opts.status ?? 'pending') as 'pending',
    chargeTarget: opts.chargeTarget ?? null,
    returnComment: opts.returnComment ?? null,
    version: opts.version ?? 1,
    createdBy: curator.id,
    updatedBy: curator.id,
  });
  return id;
}
