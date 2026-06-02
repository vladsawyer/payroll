import {
  monthlyEntries,
  projects,
  projectTeamMembers,
  timesheetEntries,
} from '@payrollinc/database/schema';
import type { DaysMap, SyncError, SyncToPaymentsResult } from '@payrollinc/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { stampCreate, touchUpdated } from '../../lib/audit';
import { sumDays } from '../../lib/calc/timesheet';
import { ConflictError } from '../../lib/errors';
import type { DbHandle } from '../../lib/guards';
import { beginIdempotent, canonicalRequestHash, completeIdempotent } from '../../lib/idempotency';
import { isPgError, PG_UNIQUE_VIOLATION } from '../../lib/pg-error';
import { ensureAssignmentForMemberResolved } from '../assignments';
import { getEffectiveMemberRate } from '../effective-rate';

/**
 * syncToPayments (payroll-nat / F-23): the INV-32 atomic idempotent transfer of
 * timesheet hours into monthly_entries.
 *
 * ONE `db.transaction`: beginIdempotent → per-member ensureAssignment (G-12,
 * shares this rollback boundary) + FOR UPDATE target entry upsert (worked
 * formula, paid-skip, INV-50 curator routing, G-09 performer seed, G-10 dev_id)
 * → completeIdempotent → COMMIT. Any HARD row error throws → the whole batch
 * (incl. auto-created assignments + seeded rate history) ROLLS BACK (bun-sql
 * real BEGIN/COMMIT/ROLLBACK). Soft problems (NULL client_role → sentinel role)
 * go to `errors[]` WITHOUT aborting. Replay/conflict/in-progress short-circuit
 * before any write (G-15).
 */

const SCOPE = 'sync_to_payments';
const SYNC_PATH_SUFFIX = '/timesheet/sync-to-payments';

/** 'YYYY-MM' → 'YYYY-MM-01' (the date stored in the month column). */
function monthToFirst(month: string): string {
  return `${month}-01`;
}

/** `worked` for a member: monthly → round((h/8)*100)/100; hourly → h. 2-dp string. */
function computeWorked(rateType: 'monthly' | 'hourly', totalHours: number): string {
  if (rateType === 'hourly') {
    return totalHours.toFixed(2);
  }
  const manDays = Math.round((totalHours / 8) * 100) / 100;
  return manDays.toFixed(2);
}

export type SyncArgs = {
  clientId: string;
  month: string;
  idempotencyKey: string;
  userId: string;
  /** TEST-ONLY: throw on the Nth processed member to exercise the rollback path. */
  __failOnMemberIndex?: number;
};

export type SyncOutcome = { result: SyncToPaymentsResult; statusCode: number };

/** The minimal member shape the sync loop reads. */
type SyncMember = {
  id: string;
  devId: string;
  projectId: string;
  clientRoleId: string | null;
  performerId: string | null;
  curatorUserId: string;
};

export async function syncToPayments(db: DbHandle, args: SyncArgs): Promise<SyncOutcome> {
  const { clientId, month, idempotencyKey, userId, __failOnMemberIndex } = args;
  const monthDate = monthToFirst(month);
  const requestHash = canonicalRequestHash({
    method: 'POST',
    path: `/api/v1/clients/${clientId}${SYNC_PATH_SUFFIX}`,
    clientId,
    month,
  });

  return db.transaction(async (tx) => {
    // ---- G-15: idempotency begin (short-circuits before any write) ----------
    const begin = await beginIdempotent(tx, { key: idempotencyKey, scope: SCOPE, requestHash });
    if (begin.state === 'replay') {
      return { result: begin.responseJson as SyncToPaymentsResult, statusCode: begin.statusCode };
    }
    if (begin.state === 'conflict_hash') {
      throw new ConflictError({ reason: 'idempotency_key_reused_different_request' });
    }
    if (begin.state === 'in_progress') {
      throw new ConflictError({ reason: 'sync_in_progress' });
    }

    // ---- fresh: load the work set ------------------------------------------
    const members = (await tx
      .select({
        id: projectTeamMembers.id,
        devId: projectTeamMembers.devId,
        projectId: projectTeamMembers.projectId,
        clientRoleId: projectTeamMembers.clientRoleId,
        performerId: projectTeamMembers.performerId,
        curatorUserId: projectTeamMembers.curatorUserId,
      })
      .from(projectTeamMembers)
      .innerJoin(projects, eq(projects.id, projectTeamMembers.projectId))
      .where(
        and(
          eq(projects.clientId, clientId),
          eq(projectTeamMembers.active, true),
          isNull(projectTeamMembers.deletedAt),
          isNull(projects.deletedAt)
          // shared module (G-01): NO curator scoping
        )
      )
      .orderBy(projectTeamMembers.id)) as SyncMember[];

    const activeMembers = members;

    // Timesheet entries for the month, keyed by member.
    const memberIds = activeMembers.map((m) => m.id);
    const tsRows =
      memberIds.length === 0
        ? []
        : await tx
            .select({ teamMemberId: timesheetEntries.teamMemberId, days: timesheetEntries.days })
            .from(timesheetEntries)
            .where(
              and(
                eq(timesheetEntries.month, monthDate),
                inArray(timesheetEntries.teamMemberId, memberIds)
              )
            );
    const daysByMember = new Map<string, DaysMap>();
    for (const r of tsRows) daysByMember.set(r.teamMemberId, (r.days as DaysMap) ?? {});

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const errors: SyncError[] = [];

    let processedIndex = 0;
    for (const member of activeMembers) {
      const days = daysByMember.get(member.id) ?? {};
      const totalHours = sumDays(days);
      if (totalHours <= 0) continue; // UR-23: only members with totalHours > 0

      // TEST-ONLY injected mid-batch failure (atomicity test).
      if (__failOnMemberIndex !== undefined && processedIndex === __failOnMemberIndex) {
        throw new Error('injected mid-batch failure');
      }
      processedIndex += 1;

      // G-12: ensure an assignment (auto-create + seed share THIS tx).
      const ensured = await ensureAssignmentForMemberResolved(
        {
          id: member.id,
          devId: member.devId,
          projectId: member.projectId,
          clientRoleId: member.clientRoleId,
          performerId: member.performerId,
        },
        month,
        member.curatorUserId, // INV-50: route by the MEMBER's curator, not the project's
        tx,
        getEffectiveMemberRate
      );
      const { assignment, sentinelRole } = ensured;
      if (sentinelRole) {
        errors.push({
          teamMemberId: member.id,
          devId: member.devId,
          reason: 'У участника нет роли заказчика — назначен под служебной ролью',
        });
      }

      const worked = computeWorked(assignment.rateType, totalHours);

      // INV-32: FOR UPDATE the target entry by the UNIQUE triple.
      const [existing] = await tx
        .select()
        .from(monthlyEntries)
        .where(
          and(
            eq(monthlyEntries.month, monthDate),
            eq(monthlyEntries.curatorUserId, member.curatorUserId),
            eq(monthlyEntries.assignmentId, assignment.id)
          )
        )
        .for('update')
        .limit(1);

      if (existing) {
        if (existing.paymentStatus === 'paid') {
          skipped += 1; // INV-32: paid entries are immutable here
          continue;
        }
        // sync carries hours only — never touches status/adjustment/comment/defer.
        await tx
          .update(monthlyEntries)
          .set({ worked, version: existing.version + 1, ...touchUpdated(userId) })
          .where(eq(monthlyEntries.id, existing.id));
        updated += 1;
        continue;
      }

      // INSERT a fresh entry. Race backstop: a concurrent insert on the UNIQUE
      // triple (23505) is treated as concurrent and surfaced in errors[].
      try {
        await tx.insert(monthlyEntries).values({
          id: crypto.randomUUID(),
          month: monthDate,
          curatorUserId: member.curatorUserId, // INV-50
          assignmentId: assignment.id,
          devId: assignment.devId, // G-10 denormalized
          worked,
          performerId: assignment.performerId, // G-09 seed
          paymentStatus: 'not_ready', // explicit DEFAULT (TR-4/CONFLICT-005)
          adjustment: '0',
          version: 1,
          ...stampCreate(userId),
        });
        created += 1;
      } catch (err) {
        if (isPgError(err, PG_UNIQUE_VIOLATION)) {
          errors.push({
            teamMemberId: member.id,
            devId: member.devId,
            reason: 'Конкурентная запись выплаты — повторите синхронизацию',
          });
          continue;
        }
        throw err; // hard error → full rollback
      }
    }

    const result: SyncToPaymentsResult = { created, updated, skipped, errors };
    await completeIdempotent(tx, {
      key: idempotencyKey,
      responseJson: result,
      statusCode: 200,
    });
    return { result, statusCode: 200 };
  });
}
