import {
  assignmentRateHistory,
  assignments,
  clientRoles,
  clients,
  projects,
} from '@payrollinc/database/schema';
import type {
  AssignmentCreateInput,
  AssignmentPatchInput,
  AssignmentRateEditInput,
} from '@payrollinc/shared';
import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import { db } from '../db';
import { activeOnly, softDelete, stampCreate, touchUpdated } from '../lib/audit';
import { ValidationError } from '../lib/errors';
import type { DbHandle } from '../lib/guards';
import { isPgError, PG_UNIQUE_VIOLATION } from '../lib/pg-error';
import { monthStart } from './effective-rate';

/**
 * Assignments (dev ↔ project ↔ role) — F-14 / payroll-tx7.
 *
 * Tier-1 master with the INV-1 partial-unique index
 * `(dev_id, project_id, role) WHERE deleted_at IS NULL` (a soft-deleted row frees
 * its slot, INV-37). Every freshly-created assignment (manual OR auto) seeds
 * exactly one `assignment_rate_history` row in the SAME transaction so
 * `getEffectiveAssignmentRate` returns a row from month one. Rate edits are
 * Tier-3 append-only (a new history row, never a mutation of an existing one).
 *
 * Shared module (G-01): list/get are visible to ALL curators — there is NO
 * `curator_user_id` scoping on this aggregate.
 *
 * Every write accepts an optional `tx | db` handle so the auto-create path
 * (`ensureAssignmentForMember`) composes inside sync's single transaction (the
 * rollback boundary discards an auto-created assignment + its seeded history —
 * no orphans, G-12 note 5).
 */

export type AssignmentRow = typeof assignments.$inferSelect;

export const duplicateAssignmentMessage = 'Назначение уже существует';

/** The sync sentinel role used when a member has no client_role (G-12 note 4). */
export const SYNCED_ROLE_SENTINEL = '__synced__';

/** Current calendar month as 'YYYY-MM'. */
function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

/** First-of-month 'YYYY-MM-01' for today (the default manual-create seed date). */
function firstOfThisMonth(): string {
  return monthStart(currentMonth());
}

/** Map a 23505 partial-unique violation to the friendly 422; rethrow anything else. */
function mapDuplicate(err: unknown): never {
  if (isPgError(err, PG_UNIQUE_VIOLATION)) {
    throw new ValidationError(duplicateAssignmentMessage);
  }
  throw err;
}

/** True if an ACTIVE assignment already occupies the (dev, project, role) slot. */
async function activeTripleExists(
  handle: DbHandle,
  devId: string,
  projectId: string,
  role: string,
  excludeId?: string
): Promise<boolean> {
  const conditions = [
    eq(assignments.devId, devId),
    eq(assignments.projectId, projectId),
    eq(assignments.role, role),
    isNull(assignments.deletedAt),
  ];
  if (excludeId) conditions.push(ne(assignments.id, excludeId));
  const [row] = await handle
    .select({ id: assignments.id })
    .from(assignments)
    .where(and(...conditions))
    .limit(1);
  return row !== undefined;
}

/* ====================================================================
 * Create
 * ==================================================================== */

/**
 * Create an assignment + seed its first rate-history row (one transaction).
 * INV-1: pre-checks the active triple for a clean 422, then relies on the DB
 * partial-unique index (23505) as the race-safe backstop. The seeded history
 * row's `effective_from` defaults to first-of-this-month (or `input.effective_from`).
 */
export async function createAssignment(
  input: AssignmentCreateInput,
  userId: string,
  handle?: DbHandle,
  opts?: { skipPreCheck?: boolean }
): Promise<AssignmentRow> {
  const run = (tx: DbHandle) => insertAssignmentWithHistory(tx, input, userId, opts);
  try {
    if (handle) return await run(handle);
    return await db.transaction(run);
  } catch (err) {
    return mapDuplicate(err);
  }
}

async function insertAssignmentWithHistory(
  tx: DbHandle,
  input: AssignmentCreateInput,
  userId: string,
  opts?: { skipPreCheck?: boolean }
): Promise<AssignmentRow> {
  if (!opts?.skipPreCheck) {
    if (await activeTripleExists(tx, input.dev_id, input.project_id, input.role)) {
      throw new ValidationError(duplicateAssignmentMessage);
    }
  }
  const id = crypto.randomUUID();
  const effectiveFrom = input.effective_from ?? firstOfThisMonth();
  const [row] = await tx
    .insert(assignments)
    .values({
      id,
      projectId: input.project_id,
      devId: input.dev_id,
      role: input.role,
      rateType: input.rate_type,
      rate: input.rate,
      rateCurrency: input.rate_currency,
      payoutCurrency: input.payout_currency,
      contractorId: input.contractor_id ?? null,
      performerId: input.performer_id ?? null,
      ...stampCreate(userId),
    })
    .returning();

  await seedRateHistory(tx, id, input.rate, input.rate_currency, effectiveFrom, userId);
  return row;
}

/** Append a single assignment_rate_history row (Tier-3, append-only). */
async function seedRateHistory(
  tx: DbHandle,
  assignmentId: string,
  rate: string,
  rateCurrency: string,
  effectiveFrom: string,
  userId: string
): Promise<void> {
  await tx.insert(assignmentRateHistory).values({
    id: crypto.randomUUID(),
    assignmentId,
    rate,
    rateCurrency,
    effectiveFrom,
    changedBy: userId,
  });
}

/* ====================================================================
 * Update (non-rate) + inline rate edit
 * ==================================================================== */

/**
 * Non-rate field edits (role / rate_type / payout_currency / contractor_id /
 * performer_id). A `role` change re-enters the INV-1 dedup space → re-checked
 * (422 on collision). Rate edits go through `updateAssignmentRate`.
 */
export async function updateAssignment(
  assignmentId: string,
  patch: AssignmentPatchInput,
  userId: string,
  handle: DbHandle = db
): Promise<AssignmentRow> {
  const [existing] = await handle
    .select()
    .from(assignments)
    .where(and(eq(assignments.id, assignmentId), isNull(assignments.deletedAt)))
    .limit(1);
  if (!existing) throw new ValidationError('Назначение не найдено');

  if (patch.role !== undefined && patch.role !== existing.role) {
    if (
      await activeTripleExists(handle, existing.devId, existing.projectId, patch.role, assignmentId)
    ) {
      throw new ValidationError(duplicateAssignmentMessage);
    }
  }

  const set: Record<string, unknown> = {};
  if (patch.role !== undefined) set.role = patch.role;
  if (patch.rate_type !== undefined) set.rateType = patch.rate_type;
  if (patch.payout_currency !== undefined) set.payoutCurrency = patch.payout_currency;
  if (patch.contractor_id !== undefined) set.contractorId = patch.contractor_id;
  if (patch.performer_id !== undefined) set.performerId = patch.performer_id;

  try {
    const [row] = await handle
      .update(assignments)
      .set({ ...set, ...touchUpdated(userId) })
      .where(and(eq(assignments.id, assignmentId), isNull(assignments.deletedAt)))
      .returning();
    return row;
  } catch (err) {
    return mapDuplicate(err);
  }
}

/**
 * Inline rate edit (UR-13): UPDATE assignments.rate/rate_currency AND APPEND a
 * new assignment_rate_history row in one transaction. Never mutates an existing
 * history row. `effective_from` defaults to first-of-this-month.
 */
export async function updateAssignmentRate(
  assignmentId: string,
  data: AssignmentRateEditInput,
  userId: string,
  handle?: DbHandle
): Promise<AssignmentRow> {
  const run = async (tx: DbHandle): Promise<AssignmentRow> => {
    const [existing] = await tx
      .select({ id: assignments.id })
      .from(assignments)
      .where(and(eq(assignments.id, assignmentId), isNull(assignments.deletedAt)))
      .limit(1);
    if (!existing) throw new ValidationError('Назначение не найдено');

    const [row] = await tx
      .update(assignments)
      .set({ rate: data.rate, rateCurrency: data.rate_currency, ...touchUpdated(userId) })
      .where(eq(assignments.id, assignmentId))
      .returning();

    await seedRateHistory(
      tx,
      assignmentId,
      data.rate,
      data.rate_currency,
      data.effective_from ?? firstOfThisMonth(),
      userId
    );
    return row;
  };
  if (handle) return run(handle);
  return db.transaction(run);
}

/* ====================================================================
 * Soft-delete + read
 * ==================================================================== */

/** Soft-delete (INV-37): sets deleted_at; the partial index then frees the slot. */
export async function softDeleteAssignment(
  assignmentId: string,
  userId: string,
  handle: DbHandle = db
): Promise<{ id: string }> {
  await handle
    .update(assignments)
    .set({ ...softDelete(), ...touchUpdated(userId) })
    .where(eq(assignments.id, assignmentId));
  return { id: assignmentId };
}

export type ListAssignmentsArgs = { devId?: string; projectId?: string };

/**
 * List active assignments (INV-37 `activeOnly`). Unscoped (G-01): NO
 * `curator_user_id` filter — visible to all curators. Optional dev/project filter.
 */
export async function listAssignments(args: ListAssignmentsArgs = {}): Promise<AssignmentRow[]> {
  const conditions = [activeOnly(assignments)];
  if (args.devId) conditions.push(eq(assignments.devId, args.devId));
  if (args.projectId) conditions.push(eq(assignments.projectId, args.projectId));
  return db
    .select()
    .from(assignments)
    .where(and(...conditions))
    .orderBy(desc(assignments.createdAt));
}

/** A live assignment by id (soft-deleted treated as absent). */
export async function getAssignment(id: string): Promise<AssignmentRow | undefined> {
  const [row] = await db
    .select()
    .from(assignments)
    .where(and(eq(assignments.id, id), isNull(assignments.deletedAt)))
    .limit(1);
  return row;
}

/* ====================================================================
 * Auto-create during sync (G-12)
 * ==================================================================== */

/** The minimal member shape the auto-create path reads. */
export type MemberForAutoCreate = {
  id: string;
  devId: string;
  projectId: string;
  clientRoleId: string | null;
  performerId: string | null;
};

/** The injected dependencies / resolved context for the auto-create path. */
export type EnsureAssignmentDeps = {
  /** Resolves the effective MEMBER rate for the month (payroll-xob resolver). */
  getEffectiveMemberRate: (
    memberId: string,
    month: string,
    tx: DbHandle
    // biome-ignore lint/suspicious/noExplicitAny: the member-rate row shape lives in effective-rate.ts; only rate/rateType/rateCurrency are read.
  ) => Promise<any>;
  /** The member's client_role.role_name, or null → sentinel '__synced__'. */
  roleName: string | null;
  /** The project's client.default_currency (for payout_currency), or null. */
  clientDefaultCurrency: string | null;
};

export type EnsureAssignmentResult = {
  assignment: AssignmentRow;
  created: boolean;
  sentinelRole: boolean;
};

/** Collapse a member rate_type to the assignment_rate_type enum (G-12 note 1). */
function collapseRateType(memberRateType: 'daily' | 'hourly' | 'monthly'): 'monthly' | 'hourly' {
  return memberRateType === 'hourly' ? 'hourly' : 'monthly'; // daily & monthly → monthly
}

/**
 * Ensure an assignment exists for a synced member (G-12). Idempotent: an
 * existing active assignment for the resolved (dev, project, role) triple is
 * returned as-is (`created: false`, no second history row). Otherwise INSERT the
 * assignment + seed its `assignment_rate_history` at month-start (YYYY-MM-01) so
 * INV-27 has a row from month one — all in the caller's `tx` (the sync
 * transaction's rollback discards an auto-created assignment + its history, no
 * orphans).
 *
 * Defaults (G-12):
 *   - role            = deps.roleName ?? '__synced__' (sentinelRole flag set)
 *   - rate/currency   = deps.getEffectiveMemberRate(member, month) (NOT member.rate raw)
 *   - rate_type       = daily→monthly, hourly→hourly, monthly→monthly
 *   - payout_currency = deps.clientDefaultCurrency ?? rate_currency
 *   - contractor_id   = NULL always (sync never invents a payer)
 *   - performer_id    = member.performer_id (copied through, even if NULL)
 */
export async function ensureAssignmentForMember(
  member: MemberForAutoCreate,
  month: string,
  curatorUserId: string,
  tx: DbHandle,
  deps: EnsureAssignmentDeps
): Promise<EnsureAssignmentResult> {
  const sentinelRole = deps.roleName === null;
  const role = deps.roleName ?? SYNCED_ROLE_SENTINEL;

  // Idempotency + race-safety: lock the slot within the caller's tx.
  const [existing] = await tx
    .select()
    .from(assignments)
    .where(
      and(
        eq(assignments.devId, member.devId),
        eq(assignments.projectId, member.projectId),
        eq(assignments.role, role),
        isNull(assignments.deletedAt)
      )
    )
    .for('update')
    .limit(1);
  if (existing) {
    return { assignment: existing, created: false, sentinelRole };
  }

  const memberRate = await deps.getEffectiveMemberRate(member.id, month, tx);
  if (!memberRate) {
    throw new ValidationError('Не удалось определить ставку участника для синхронизации');
  }
  const rate: string = memberRate.rate;
  const rateCurrency: string = memberRate.rateCurrency;
  const rateType = collapseRateType(memberRate.rateType);
  const payoutCurrency = deps.clientDefaultCurrency ?? rateCurrency;

  const id = crypto.randomUUID();
  const [assignment] = await tx
    .insert(assignments)
    .values({
      id,
      projectId: member.projectId,
      devId: member.devId,
      role,
      rateType,
      rate,
      rateCurrency,
      payoutCurrency,
      contractorId: null, // G-12 note 3 — always NULL, FD chooses later
      performerId: member.performerId, // copied through (may be NULL)
      ...stampCreate(curatorUserId),
    })
    .returning();

  await seedRateHistory(tx, id, rate, rateCurrency, monthStart(month), curatorUserId);

  return { assignment, created: true, sentinelRole };
}

/**
 * Sync helper: resolve the member's client_role.role_name and the project's
 * client.default_currency, then call `ensureAssignmentForMember`. Kept separate
 * from the pure auto-create so the latter stays dependency-injected/testable.
 */
export async function ensureAssignmentForMemberResolved(
  member: MemberForAutoCreate,
  month: string,
  curatorUserId: string,
  tx: DbHandle,
  getEffectiveMemberRate: EnsureAssignmentDeps['getEffectiveMemberRate']
): Promise<EnsureAssignmentResult> {
  let roleName: string | null = null;
  if (member.clientRoleId) {
    const [role] = await tx
      .select({ roleName: clientRoles.roleName })
      .from(clientRoles)
      .where(eq(clientRoles.id, member.clientRoleId))
      .limit(1);
    roleName = role?.roleName ?? null;
  }
  const [proj] = await tx
    .select({ defaultCurrency: clients.defaultCurrency })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(eq(projects.id, member.projectId))
    .limit(1);
  return ensureAssignmentForMember(member, month, curatorUserId, tx, {
    getEffectiveMemberRate,
    roleName,
    clientDefaultCurrency: proj?.defaultCurrency ?? null,
  });
}

/** A pure equality check (referenced by the sentinel-aware UI). */
export function isSyncedRole(role: string): boolean {
  return role === SYNCED_ROLE_SENTINEL;
}
