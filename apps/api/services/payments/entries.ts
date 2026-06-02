import {
  assignments,
  clientRoles,
  contractors,
  developers,
  monthlyEntries,
  paymentSplits,
  performers,
  projects,
  projectTeamMembers,
} from '@payrollinc/database/schema';
import { and, between, eq, isNull } from 'drizzle-orm';
import { touchUpdated } from '../../lib/audit';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import type { DbHandle } from '../../lib/guards';
import { isPgError, PG_UNIQUE_VIOLATION } from '../../lib/pg-error';
import { anySplitExists, type Tx } from '../../lib/tx';
import type { PayoutBreakdown } from './payout';
import { computeEntryPayout } from './payout';

/**
 * monthly_entries CRUD service (payroll-8uk / F-16).
 *
 * Curator-scoped aggregate (G-01). `dev_id` is denormalized at write (G-10) and
 * `curator_user_id` is routed from `project_team_members.curator_user_id`
 * (INV-50, NOT the caller). The worked/adjustment/comment edit is gated by the
 * G-e edit-lock (`status∈{payment_ready,paid} OR any split exists for
 * (month,dev_id)`, INV-24) and uses the optimistic-version compound update.
 *
 * The list projects the 11 display columns + the cross-feature contract fields
 * (`payment_status`, `deferred_to_month`, `version`, `entry_edit_locked`) that
 * F-17/F-18/F-21 consume, plus the inline `calc_payout` breakdown for the modal.
 */

export type MonthlyEntryRow = typeof monthlyEntries.$inferSelect;

const duplicateEntryMessage = 'Запись за этот месяц уже существует';
export const entryEditLockedMessage =
  'Редактирование закрыто: выплата готова/оплачена или есть сплиты';

/** The minimal entry shape the edit-lock predicate reads. */
type LockableEntry = { month: string; devId: string; paymentStatus: string };

/**
 * G-e edit-lock (INV-24): worked/adjustment editable iff
 * `payment_status NOT IN ('payment_ready','paid')` AND NO split exists for
 * `(month, dev_id)`. Uses `anySplitExists` (the FACT-018 "any split" branch) —
 * NOT `hasReadyOrPaidSplit` (that is the defer-guard G-d). Shared with F-21.
 */
export async function entryEditLocked(handle: DbHandle, entry: LockableEntry): Promise<boolean> {
  if (entry.paymentStatus === 'payment_ready' || entry.paymentStatus === 'paid') {
    return true;
  }
  // anySplitExists is typed for the tx handle; the pooled db is API-compatible.
  return anySplitExists(handle as unknown as Tx, entry.month, entry.devId, paymentSplits);
}

/** Resolve the assignment's denormalized dev_id + routed curator_user_id (INV-50). */
async function resolveAssignmentRouting(
  handle: DbHandle,
  assignmentId: string
): Promise<{ devId: string; curatorUserId: string }> {
  const [a] = await handle
    .select({ devId: assignments.devId })
    .from(assignments)
    .where(and(eq(assignments.id, assignmentId), isNull(assignments.deletedAt)))
    .limit(1);
  if (!a) {
    throw new ValidationError('Назначение не найдено');
  }
  // curator_user_id from the assignment's team-member row (INV-50). A dev can
  // have one active team membership in the project; pick the active one.
  const [m] = await handle
    .select({ curatorUserId: projectTeamMembers.curatorUserId })
    .from(projectTeamMembers)
    .innerJoin(assignments, eq(assignments.projectId, projectTeamMembers.projectId))
    .where(
      and(
        eq(assignments.id, assignmentId),
        eq(projectTeamMembers.devId, a.devId),
        isNull(projectTeamMembers.deletedAt)
      )
    )
    .limit(1);
  if (!m) {
    throw new ValidationError('Не найдено кураторство для назначения');
  }
  return { devId: a.devId, curatorUserId: m.curatorUserId };
}

/** Map a 23505 UNIQUE(month,curator,assignment) violation → 422 (INV-2). */
function mapDuplicate(err: unknown): never {
  if (isPgError(err, PG_UNIQUE_VIOLATION)) {
    throw new ValidationError(duplicateEntryMessage);
  }
  throw err;
}

/**
 * Explicit create (POST /payments). Denormalizes `dev_id` (G-10) and routes
 * `curator_user_id` from the team-member (INV-50). UNIQUE conflict → 422 (INV-2).
 */
export async function createEntry(
  handle: DbHandle,
  args: { assignmentId: string; month: string; userId: string }
): Promise<MonthlyEntryRow> {
  const { assignmentId, month, userId } = args;
  const { devId, curatorUserId } = await resolveAssignmentRouting(handle, assignmentId);
  try {
    const [row] = await handle
      .insert(monthlyEntries)
      .values({
        id: crypto.randomUUID(),
        month,
        curatorUserId,
        assignmentId,
        devId,
        worked: '0',
        adjustment: '0',
        paymentStatus: 'not_ready',
        version: 1,
        updatedBy: userId,
      })
      .returning();
    return row;
  } catch (err) {
    return mapDuplicate(err);
  }
}

/**
 * Copy-prior-month seeding (FR-CUR-03). On first open of a month for a curator
 * (no entries for `(curator, month)`): copy the PRIOR month's entries (reset
 * worked/adjustment/status/version); if no prior month, seed one entry per
 * active assignment whose team-member row has `curator_user_id = self` (INV-50).
 * Idempotent via the UNIQUE triple (`onConflictDoNothing`); runs in one txn.
 */
export async function ensureMonthSeeded(
  handle: DbHandle,
  args: { curatorUserId: string; month: string; userId: string }
): Promise<void> {
  const { curatorUserId, month, userId } = args;
  const existing = await handle
    .select({ id: monthlyEntries.id })
    .from(monthlyEntries)
    .where(and(eq(monthlyEntries.month, month), eq(monthlyEntries.curatorUserId, curatorUserId)))
    .limit(1);
  if (existing.length > 0) {
    return; // already seeded
  }

  const priorMonth = priorMonthOf(month);
  const run = async (tx: Tx) => {
    const prior = await tx
      .select({ assignmentId: monthlyEntries.assignmentId, devId: monthlyEntries.devId })
      .from(monthlyEntries)
      .where(
        and(eq(monthlyEntries.month, priorMonth), eq(monthlyEntries.curatorUserId, curatorUserId))
      );

    const seeds =
      prior.length > 0
        ? prior
        : await tx
            .selectDistinct({ assignmentId: assignments.id, devId: assignments.devId })
            .from(assignments)
            .innerJoin(
              projectTeamMembers,
              and(
                eq(projectTeamMembers.projectId, assignments.projectId),
                eq(projectTeamMembers.devId, assignments.devId)
              )
            )
            .where(
              and(
                eq(projectTeamMembers.curatorUserId, curatorUserId),
                isNull(assignments.deletedAt),
                isNull(projectTeamMembers.deletedAt)
              )
            );

    for (const s of seeds) {
      await tx
        .insert(monthlyEntries)
        .values({
          id: crypto.randomUUID(),
          month,
          curatorUserId,
          assignmentId: s.assignmentId,
          devId: s.devId,
          worked: '0',
          adjustment: '0',
          paymentStatus: 'not_ready',
          version: 1,
          updatedBy: userId,
        })
        .onConflictDoNothing();
    }
  };

  // The seed runs as one atomic unit (a forced mid-seed failure rolls back all
  // rows). Both the pooled db and a transaction handle expose `.transaction`
  // (the latter opens a savepoint), so the multi-insert is always atomic.
  await (handle as unknown as Tx).transaction(run);
}

/** 'YYYY-MM-01' → the prior month's 'YYYY-MM-01'. */
export function priorMonthOf(monthDate: string): string {
  const [y, m] = monthDate.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, 1));
  d.setUTCMonth(d.getUTCMonth() - 1);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * Curator worked/adjustment/comment edit. FIRST runs the G-e edit-lock (422 if
 * locked, before any write), then an optimistic-version UPDATE
 * (`WHERE id AND version` → 0 rows = 409). Bumps `version` + stamps audit; never
 * writes `payment_status`/`deferred_to_month`.
 */
export async function updateEntry(
  handle: DbHandle,
  args: {
    id: string;
    expectedVersion: number;
    patch: { worked?: string; adjustment?: string; comment?: string | null };
    userId: string;
  }
): Promise<MonthlyEntryRow> {
  const { id, expectedVersion, patch, userId } = args;
  const [entry] = await handle
    .select()
    .from(monthlyEntries)
    .where(eq(monthlyEntries.id, id))
    .limit(1);
  if (!entry) {
    throw new NotFoundError();
  }
  if (await entryEditLocked(handle, entry)) {
    throw new ValidationError(entryEditLockedMessage);
  }

  const set: Record<string, unknown> = {};
  if (patch.worked !== undefined) set.worked = patch.worked;
  if (patch.adjustment !== undefined) set.adjustment = patch.adjustment;
  if (patch.comment !== undefined) set.comment = patch.comment;

  const updated = await handle
    .update(monthlyEntries)
    .set({ ...set, version: entry.version + 1, ...touchUpdated(userId) })
    .where(and(eq(monthlyEntries.id, id), eq(monthlyEntries.version, expectedVersion)))
    .returning();
  if (updated.length === 1) {
    return updated[0];
  }
  const [current] = await handle
    .select()
    .from(monthlyEntries)
    .where(eq(monthlyEntries.id, id))
    .limit(1);
  if (!current) throw new NotFoundError();
  throw new ConflictError(current);
}

export type EntryListRow = {
  id: string;
  curatorUserId: string;
  assignmentId: string;
  devId: string;
  // 11 display columns
  developer: string;
  project: string;
  clientRole: string | null;
  rateType: 'monthly' | 'hourly';
  rate: string | null;
  worked: string;
  payout: string;
  paymentStatus: string;
  comment: string | null;
  contractor: string | null;
  performer: string | null;
  // cross-feature contract fields
  adjustment: string;
  deferredToMonth: string | null;
  version: number;
  entryEditLocked: boolean;
  breakdown: PayoutBreakdown;
};

/**
 * Participant-curator list (G-01). Projects the 11 display columns + the
 * cross-feature contract fields + inline payout breakdown. `Ставка` = the
 * effective ASSIGNMENT rate at YYYY-MM-01 (INV-27); `К выплате` = calcPayout.
 */
export async function listEntries(
  handle: DbHandle,
  args: { curatorUserId: string; month: string; endMonth?: string }
): Promise<EntryListRow[]> {
  const { curatorUserId, month, endMonth } = args;
  const monthPredicate = endMonth
    ? between(monthlyEntries.month, month, endMonth)
    : eq(monthlyEntries.month, month);

  const rows = await handle
    .select({
      id: monthlyEntries.id,
      curatorUserId: monthlyEntries.curatorUserId,
      assignmentId: monthlyEntries.assignmentId,
      devId: monthlyEntries.devId,
      month: monthlyEntries.month,
      worked: monthlyEntries.worked,
      adjustment: monthlyEntries.adjustment,
      paymentStatus: monthlyEntries.paymentStatus,
      deferredToMonth: monthlyEntries.deferredToMonth,
      comment: monthlyEntries.comment,
      version: monthlyEntries.version,
      developer: developers.name,
      project: projects.name,
      clientRole: clientRoles.roleName,
      rateType: assignments.rateType,
      payoutCurrency: assignments.payoutCurrency,
      contractor: contractors.companyName,
      performer: performers.fullName,
    })
    .from(monthlyEntries)
    .innerJoin(assignments, eq(assignments.id, monthlyEntries.assignmentId))
    .innerJoin(developers, eq(developers.id, monthlyEntries.devId))
    .innerJoin(projects, eq(projects.id, assignments.projectId))
    // client_role via the team-member that routed this entry's curator (INV-50),
    // not "all roles of the client" (which would multiply rows).
    .leftJoin(
      projectTeamMembers,
      and(
        eq(projectTeamMembers.projectId, assignments.projectId),
        eq(projectTeamMembers.devId, monthlyEntries.devId),
        eq(projectTeamMembers.curatorUserId, monthlyEntries.curatorUserId),
        isNull(projectTeamMembers.deletedAt)
      )
    )
    .leftJoin(clientRoles, eq(clientRoles.id, projectTeamMembers.clientRoleId))
    .leftJoin(contractors, eq(contractors.id, assignments.contractorId))
    .leftJoin(performers, eq(performers.id, monthlyEntries.performerId))
    .where(and(monthPredicate, eq(monthlyEntries.curatorUserId, curatorUserId)));

  const out: EntryListRow[] = [];
  for (const r of rows) {
    const computed = await computeEntryPayout(handle, {
      assignmentId: r.assignmentId,
      month: r.month,
      worked: r.worked,
      rateType: r.rateType,
      payoutCurrency: r.payoutCurrency,
    });
    const locked = await entryEditLocked(handle, {
      month: r.month,
      devId: r.devId,
      paymentStatus: r.paymentStatus,
    });
    out.push({
      id: r.id,
      curatorUserId: r.curatorUserId,
      assignmentId: r.assignmentId,
      devId: r.devId,
      developer: r.developer,
      project: r.project,
      clientRole: r.clientRole,
      rateType: r.rateType,
      rate: computed.rate,
      worked: r.worked,
      payout: computed.payout,
      paymentStatus: r.paymentStatus,
      comment: r.comment,
      contractor: r.contractor,
      performer: r.performer,
      adjustment: r.adjustment,
      deferredToMonth: r.deferredToMonth,
      version: r.version,
      entryEditLocked: locked,
      breakdown: computed.breakdown,
    });
  }
  return out;
}
