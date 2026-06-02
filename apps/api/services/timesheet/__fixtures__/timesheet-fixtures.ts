import {
  assignmentRateHistory,
  assignments,
  clientRoles,
  clients,
  developers,
  idempotencyKeys,
  monthlyEntries,
  performers,
  projects,
  projectTeamMembers,
  projectTeamRateHistory,
  rates,
  timesheetEntries,
  user,
} from '@payrollinc/database/schema';
import { sql } from 'drizzle-orm';
import { db } from '../../../db';

/**
 * Per-test fixture graph for the timesheet grid (payroll-cd8) + sync
 * (payroll-nat). Unlike the payments fixtures, this seeds
 * `project_team_rate_history` so `getEffectiveMemberRate` (YYYY-MM-15) resolves
 * a row — the grid's member-rate path (INV-28/29).
 */

const MONEY = '100.0000';

export async function truncateTimesheet(): Promise<void> {
  await db.execute(sql`TRUNCATE TABLE
    idempotency_keys,
    monthly_entries, timesheet_entries,
    assignment_rate_history, assignments,
    project_team_rate_history, project_team_members,
    rates, prod_calendar,
    client_roles, projects, clients,
    performers, developers
    RESTART IDENTITY CASCADE`);
}

export type TsUsers = {
  curator: string;
  curator2: string;
  fd: string;
  cleanup: () => Promise<void>;
};

export async function seedTsUsers(): Promise<TsUsers> {
  const mk = async (role: 'curator' | 'fd') => {
    const id = crypto.randomUUID();
    await db.insert(user).values({
      id,
      name: role,
      email: `${id}@ex.test`,
      emailVerified: false,
      role,
    });
    return id;
  };
  const curator = await mk('curator');
  const curator2 = await mk('curator');
  const fd = await mk('fd');
  return {
    curator,
    curator2,
    fd,
    cleanup: async () => {
      await db.execute(sql`DELETE FROM "user" WHERE id IN (${curator}, ${curator2}, ${fd})`);
    },
  };
}

export type SeedClientProjectOpts = {
  curatorUserId: string;
  /** clients.default_currency (used by sync's auto-create payout currency). */
  defaultCurrency?: string;
  /** projects.curator_user_id — seed DIFFERENT from member's to prove INV-50. */
  projectCuratorUserId?: string;
  projectName?: string;
};

export type ClientProjectIds = { clientId: string; projectId: string };

/** Insert a client + one project. Returns the ids. */
export async function seedClientProject(opts: SeedClientProjectOpts): Promise<ClientProjectIds> {
  const {
    curatorUserId,
    defaultCurrency = null,
    projectCuratorUserId = curatorUserId,
    projectName = 'Proj',
  } = opts;
  const clientId = crypto.randomUUID();
  await db.insert(clients).values({
    id: clientId,
    name: 'Client',
    curatorUserId,
    defaultCurrency,
    updatedBy: curatorUserId,
  });
  const projectId = crypto.randomUUID();
  await db.insert(projects).values({
    id: projectId,
    clientId,
    curatorUserId: projectCuratorUserId,
    name: projectName,
    updatedBy: curatorUserId,
  });
  return { clientId, projectId };
}

export type SeedProjectOpts = {
  clientId: string;
  curatorUserId: string;
  projectCuratorUserId?: string;
  projectName?: string;
};

/** Insert an extra project under an existing client. Returns its id. */
export async function seedProject(opts: SeedProjectOpts): Promise<string> {
  const {
    clientId,
    curatorUserId,
    projectCuratorUserId = curatorUserId,
    projectName = 'Proj2',
  } = opts;
  const projectId = crypto.randomUUID();
  await db.insert(projects).values({
    id: projectId,
    clientId,
    curatorUserId: projectCuratorUserId,
    name: projectName,
    updatedBy: curatorUserId,
  });
  return projectId;
}

export type SeedMemberOpts = {
  projectId: string;
  clientId: string;
  /** project_team_members.curator_user_id (INV-50 routing source). */
  curatorUserId: string;
  /** member rate_type (drives sync worked formula + grid rate display). */
  rateType?: 'daily' | 'hourly' | 'monthly';
  rate?: string;
  rateCurrency?: string;
  /** null → sentinel role on sync (G-12 note 4). */
  withClientRole?: boolean;
  active?: boolean;
  deleted?: boolean;
  withPerformer?: boolean;
  rateEffectiveFrom?: string;
  devName?: string;
};

export type MemberIds = {
  memberId: string;
  devId: string;
  performerId: string | null;
  clientRoleId: string | null;
};

/**
 * Insert a developer + (optional) performer + (optional) client_role + a
 * project_team_member + a project_team_rate_history row (so the YYYY-MM-15
 * member-rate resolver returns a row). Returns the ids.
 */
export async function seedMember(opts: SeedMemberOpts): Promise<MemberIds> {
  const {
    projectId,
    clientId,
    curatorUserId,
    rateType = 'monthly',
    rate = MONEY,
    rateCurrency = 'USD',
    withClientRole = true,
    active = true,
    deleted = false,
    withPerformer = true,
    rateEffectiveFrom = '2026-01-01',
    devName = 'Dev',
  } = opts;

  const devId = crypto.randomUUID();
  await db.insert(developers).values({ id: devId, name: devName, updatedBy: curatorUserId });

  let performerId: string | null = null;
  if (withPerformer) {
    performerId = crypto.randomUUID();
    await db.insert(performers).values({
      id: performerId,
      devId,
      fullName: 'Performer',
      updatedBy: curatorUserId,
    });
  }

  let clientRoleId: string | null = null;
  if (withClientRole) {
    clientRoleId = crypto.randomUUID();
    await db.insert(clientRoles).values({
      id: clientRoleId,
      clientId,
      roleName: `Backend-${clientRoleId.slice(0, 6)}`,
      rateType: rateType === 'hourly' ? 'hourly' : 'monthly',
      rate: MONEY,
      currency: rateCurrency,
      updatedBy: curatorUserId,
    });
  }

  const memberId = crypto.randomUUID();
  await db.insert(projectTeamMembers).values({
    id: memberId,
    projectId,
    devId,
    performerId,
    clientRoleId,
    curatorUserId,
    startDate: '2026-01-01',
    active,
    rate,
    rateType,
    rateCurrency,
    rateEffectiveFrom,
    updatedBy: curatorUserId,
    deletedAt: deleted ? new Date() : null,
  });

  // The interval-containing rate-history row the YYYY-MM-15 resolver reads.
  await db.insert(projectTeamRateHistory).values({
    id: crypto.randomUUID(),
    memberId,
    rate,
    rateCurrency,
    rateType,
    effectiveFrom: rateEffectiveFrom,
    effectiveTo: null,
    changedBy: curatorUserId,
  });

  return { memberId, devId, performerId, clientRoleId };
}

export type SeedTsEntryOpts = {
  projectId: string;
  teamMemberId: string;
  month?: string;
  days?: Record<string, number>;
  version?: number;
  updatedBy: string;
};

/** Insert a single timesheet_entries row. Returns its id. */
export async function seedTsEntry(opts: SeedTsEntryOpts): Promise<string> {
  const { projectId, teamMemberId, month = '2026-06-01', days = {}, version = 1, updatedBy } = opts;
  const id = crypto.randomUUID();
  await db.insert(timesheetEntries).values({
    id,
    month,
    projectId,
    teamMemberId,
    days,
    version,
    updatedBy,
  });
  return id;
}

export type SeedTsRatesOpts = { month?: string; workDays?: number };

/** Seed a rates row (work_days) for a month. */
export async function seedTsRates(opts: SeedTsRatesOpts = {}): Promise<void> {
  const { month = '2026-06-01', workDays = 20 } = opts;
  await db.insert(rates).values({ id: crypto.randomUUID(), month, workDays });
}

export { assignments, assignmentRateHistory, idempotencyKeys, monthlyEntries };
