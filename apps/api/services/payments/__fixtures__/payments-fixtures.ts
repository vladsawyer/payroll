import {
  assignmentRateHistory,
  assignments,
  clientRoles,
  clients,
  contractors,
  developers,
  docTasks,
  monthlyEntries,
  paymentSplits,
  performerContracts,
  performers,
  projects,
  projectTeamMembers,
  rateCurrencies,
  rates,
  user,
} from '@payrollinc/database/schema';
import { sql } from 'drizzle-orm';
import { db } from '../../../db';

/**
 * Per-test fixture graph for the payments services (8uk/eg8/3xp/2l5).
 *
 * `truncatePayments()` clears the payment aggregates + their fixture masters in
 * FK-safe order; call it in `beforeEach`. Helpers insert a minimal graph and
 * return ids so a test can compose exactly the shape it needs (status, splits,
 * rates, contractor/performer/EDO).
 *
 * Users are NOT truncated here (Better-Auth rows) — seed two curators + an FD
 * once via `seedUsers()` in `beforeAll`, reuse across tests.
 */

const MONEY = '100.0000';

export async function truncatePayments(): Promise<void> {
  // Children → parents. monthly_entries / payment_splits / doc_tasks reference
  // assignments/developers/contractors/performers; rate_currencies → rates.
  await db.execute(sql`TRUNCATE TABLE
    monthly_entries, payment_splits, doc_tasks,
    assignment_rate_history, assignments,
    project_team_members,
    rate_currencies, rates,
    client_roles, projects, clients,
    performers, contractors, developers
    RESTART IDENTITY CASCADE`);
}

export type SeededUsers = {
  curator: string;
  curator2: string;
  fd: string;
  cleanup: () => Promise<void>;
};

/** Seed two curators + an FD (Better-Auth `user` rows). */
export async function seedUsers(): Promise<SeededUsers> {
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

export type GraphIds = {
  devId: string;
  projectId: string;
  clientId: string;
  clientRoleId: string;
  contractorId: string;
  performerId: string;
  assignmentId: string;
  memberId: string;
};

export type SeedGraphOpts = {
  curatorUserId: string;
  /** assignment rate_type (drives calc monthly vs hourly). Default monthly. */
  rateType?: 'monthly' | 'hourly';
  rate?: string;
  rateCurrency?: string;
  payoutCurrency?: string;
  /** performer.edo_enabled (drives the EDO blocked-reason branch). */
  edoEnabled?: boolean;
  /** assignment.contractor_id present? Default true. */
  withContractor?: boolean;
  /** assignment.performer_id present? Default true. */
  withPerformer?: boolean;
  /** rate-history effective_from. Default 2026-01-01. */
  effectiveFrom?: string;
  devName?: string;
  projectName?: string;
};

/**
 * Insert a full graph (developer → client → project → client_role →
 * contractor/performer → assignment + a rate-history row + a team-member with
 * curator_user_id). Returns the ids.
 */
export async function seedGraph(opts: SeedGraphOpts): Promise<GraphIds> {
  const {
    curatorUserId,
    rateType = 'monthly',
    rate = MONEY,
    rateCurrency = 'USD',
    payoutCurrency = 'USD',
    edoEnabled = false,
    withContractor = true,
    withPerformer = true,
    effectiveFrom = '2026-01-01',
    devName = 'Dev',
    projectName = 'Proj',
  } = opts;

  const devId = crypto.randomUUID();
  await db.insert(developers).values({ id: devId, name: devName, updatedBy: curatorUserId });

  const clientId = crypto.randomUUID();
  await db.insert(clients).values({
    id: clientId,
    name: 'Client',
    curatorUserId,
    updatedBy: curatorUserId,
  });

  const projectId = crypto.randomUUID();
  await db.insert(projects).values({
    id: projectId,
    clientId,
    curatorUserId,
    name: projectName,
    updatedBy: curatorUserId,
  });

  const clientRoleId = crypto.randomUUID();
  await db.insert(clientRoles).values({
    id: clientRoleId,
    clientId,
    roleName: 'Backend',
    rateType: 'monthly',
    rate: MONEY,
    currency: rateCurrency,
    updatedBy: curatorUserId,
  });

  const contractorId = crypto.randomUUID();
  await db.insert(contractors).values({
    id: contractorId,
    jurisdiction: 'RU',
    companyName: 'Payer',
    updatedBy: curatorUserId,
  });

  const performerId = crypto.randomUUID();
  await db.insert(performers).values({
    id: performerId,
    devId,
    fullName: 'Performer',
    edoEnabled,
    updatedBy: curatorUserId,
  });

  const assignmentId = crypto.randomUUID();
  await db.insert(assignments).values({
    id: assignmentId,
    projectId,
    devId,
    role: `Backend-${assignmentId.slice(0, 8)}`,
    rateType,
    rate,
    rateCurrency,
    payoutCurrency,
    contractorId: withContractor ? contractorId : null,
    performerId: withPerformer ? performerId : null,
    updatedBy: curatorUserId,
  });

  await db.insert(assignmentRateHistory).values({
    id: crypto.randomUUID(),
    assignmentId,
    rate,
    rateCurrency,
    effectiveFrom,
    changedBy: curatorUserId,
  });

  const memberId = crypto.randomUUID();
  await db.insert(projectTeamMembers).values({
    id: memberId,
    projectId,
    devId,
    performerId,
    clientRoleId,
    curatorUserId,
    startDate: '2026-01-01',
    rate: MONEY,
    rateType: 'monthly',
    rateCurrency,
    rateEffectiveFrom: '2026-01-01',
    updatedBy: curatorUserId,
  });

  return {
    devId,
    projectId,
    clientId,
    clientRoleId,
    contractorId,
    performerId,
    assignmentId,
    memberId,
  };
}

export type SeedEntryOpts = {
  curatorUserId: string;
  graph: GraphIds;
  month?: string;
  status?: 'not_ready' | 'ready' | 'deferred' | 'payment_ready' | 'paid';
  worked?: string;
  adjustment?: string;
  deferredToMonth?: string | null;
  version?: number;
  withContractor?: boolean;
  withPerformer?: boolean;
};

/** Insert a single monthly_entries row. Returns its id. */
export async function seedEntry(opts: SeedEntryOpts): Promise<string> {
  const {
    curatorUserId,
    graph,
    month = '2026-06-01',
    status = 'not_ready',
    worked = '0',
    adjustment = '0',
    deferredToMonth = null,
    version = 1,
    withContractor = true,
    withPerformer = true,
  } = opts;
  const id = crypto.randomUUID();
  await db.insert(monthlyEntries).values({
    id,
    month,
    curatorUserId,
    assignmentId: graph.assignmentId,
    devId: graph.devId,
    worked,
    adjustment,
    paymentStatus: status,
    deferredToMonth,
    performerId: withPerformer ? graph.performerId : null,
    version,
    updatedBy: curatorUserId,
  });
  // contractor is resolved off the assignment for the blocked-reason guard; the
  // toggle is on the assignment, not the entry.
  void withContractor;
  return id;
}

export type SeedSplitOpts = {
  graph: GraphIds;
  month?: string;
  status?: 'not_ready' | 'ready' | 'payment_ready' | 'paid';
  devId?: string;
  amount?: string;
  currency?: string;
};

/** Insert a single payment_splits row for (month, dev_id). Returns its id. */
export async function seedSplit(opts: SeedSplitOpts): Promise<string> {
  const {
    graph,
    month = '2026-06-01',
    status = 'not_ready',
    devId = opts.graph.devId,
    amount = MONEY,
    currency = 'USD',
  } = opts;
  const id = crypto.randomUUID();
  await db.insert(paymentSplits).values({
    id,
    month,
    devId,
    contractorId: graph.contractorId,
    performerId: graph.performerId,
    amount,
    currency,
    status,
  });
  return id;
}

export type SeedContractOpts = {
  graph: GraphIds;
  jurisdiction?: 'RU' | 'US';
  contractExists?: boolean;
};

/**
 * Insert a performer_contracts row for the graph's (performer, contractor) pair
 * (INV-12). Default RU jurisdiction + contract_exists=true (the "savable" case).
 */
export async function seedContract(opts: SeedContractOpts): Promise<string> {
  const { graph, jurisdiction = 'RU', contractExists = true } = opts;
  const id = crypto.randomUUID();
  await db.insert(performerContracts).values({
    id,
    performerId: graph.performerId,
    contractorId: graph.contractorId,
    jurisdiction,
    contractExists,
  });
  return id;
}

export type SeedDocTaskOpts = {
  curatorUserId: string;
  devId: string;
  month?: string;
  status?: 'pending' | 'done';
  edoSigned?: boolean;
  edoSignedAt?: string | null;
  task?: string | null;
  docReady?: 'not_ready' | 'ready';
  version?: number;
};

/** Insert a doc_tasks row for (month, curator_user_id, dev_id). Returns its id. */
export async function seedDocTask(opts: SeedDocTaskOpts): Promise<string> {
  const {
    curatorUserId,
    devId,
    month = '2026-06-01',
    status = 'pending',
    edoSigned = false,
    edoSignedAt = null,
    task = null,
    docReady = 'not_ready',
    version = 1,
  } = opts;
  const id = crypto.randomUUID();
  await db.insert(docTasks).values({
    id,
    month,
    curatorUserId,
    devId,
    task,
    docReady,
    status,
    edoSigned,
    edoSignedAt,
    version,
    updatedBy: curatorUserId,
  });
  return id;
}

export type SeedRatesOpts = {
  month?: string;
  workDays?: number;
  /** currency → { rate, nominal, buy, sell } activated rows. */
  currencies?: Record<string, { rate: string; nominal?: number; buy?: string; sell?: string }>;
};

/** Seed a rates row + activated rate_currencies for a month. Returns rates id. */
export async function seedRates(opts: SeedRatesOpts = {}): Promise<string> {
  const { month = '2026-06-01', workDays = 20, currencies = {} } = opts;
  const id = crypto.randomUUID();
  await db.insert(rates).values({ id, month, workDays });
  for (const [code, cfg] of Object.entries(currencies)) {
    await db.insert(rateCurrencies).values({
      id: crypto.randomUUID(),
      ratesId: id,
      currencyCode: code,
      rate: cfg.rate,
      nominal: cfg.nominal ?? 1,
      buy: cfg.buy ?? '0',
      sell: cfg.sell ?? '0',
    });
  }
  return id;
}
