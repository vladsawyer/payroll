import { projectTeamSystemAccess } from '@payrollinc/database/schema';
import type { GrantAccessInput, RevokeAccessInput, SystemAccess } from '@payrollinc/shared';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import { NotFoundError, ValidationError } from '../lib/errors';
import { isPgError, PG_UNIQUE_VIOLATION } from '../lib/pg-error';
import { appendMemberEvent } from './member-events';

/**
 * Per-member onboarding / system-access (F-08 / payroll-i9j).
 *
 * Fixed-list ENUM (Jira|Claude|Confluence|Zoom). INV-8: the partial-unique
 * `UNIQUE(member_id, system) WHERE revoked_date IS NULL` rejects a second ACTIVE
 * grant of the same system → 422 via the `23505` catch (race-safe, no
 * pre-SELECT). Revoke is a state change (`revoked_date`), never a row delete, and
 * frees the partial-unique slot for a later re-grant. Every grant/revoke appends
 * an `access` event through the shared `appendMemberEvent` helper.
 */

export type SystemAccessRow = typeof projectTeamSystemAccess.$inferSelect;

export const duplicateAccessMessage = 'Доступ уже выдан';
export const noOpenGrantMessage = 'Активный доступ не найден';

/** Today as 'YYYY-MM-DD' (UTC). */
function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Grant a system to a member (active row). INV-8 dup-active → 422. Appends an
 * `access` event. The grant + event run in one transaction so a failed event
 * does not leave an orphan grant.
 */
export async function grantAccess(
  memberId: string,
  data: GrantAccessInput,
  userId: string
): Promise<SystemAccessRow> {
  const grantedDate = data.granted_date ?? today();
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(projectTeamSystemAccess)
        .values({
          id: crypto.randomUUID(),
          memberId,
          system: data.system,
          grantedDate,
          revokedDate: null,
        })
        .returning();
      await appendMemberEvent(tx, memberId, {
        date: grantedDate,
        eventType: 'access',
        text: `Выдан доступ: ${data.system}`,
        createdBy: userId,
      });
      return row;
    });
  } catch (err) {
    if (isPgError(err, PG_UNIQUE_VIOLATION)) {
      throw new ValidationError(duplicateAccessMessage);
    }
    throw err;
  }
}

/**
 * Revoke the open grant of a system for a member (sets `revoked_date`). 404 if
 * there is no open grant to revoke (nothing changed, no event). Appends an
 * `access` event on success.
 */
export async function revokeAccess(
  memberId: string,
  system: SystemAccess,
  data: RevokeAccessInput,
  userId: string
): Promise<SystemAccessRow> {
  const revokedDate = data.revoked_date ?? today();
  return db.transaction(async (tx) => {
    const [open] = await tx
      .select()
      .from(projectTeamSystemAccess)
      .where(
        and(
          eq(projectTeamSystemAccess.memberId, memberId),
          eq(projectTeamSystemAccess.system, system),
          isNull(projectTeamSystemAccess.revokedDate)
        )
      )
      .for('update')
      .limit(1);
    if (!open) throw new NotFoundError(noOpenGrantMessage);

    const [row] = await tx
      .update(projectTeamSystemAccess)
      .set({ revokedDate })
      .where(eq(projectTeamSystemAccess.id, open.id))
      .returning();

    await appendMemberEvent(tx, memberId, {
      date: revokedDate,
      eventType: 'access',
      text: `Отозван доступ: ${system}`,
      createdBy: userId,
    });
    return row;
  });
}

/** Revoke by access-id (route convenience). 404 if missing/already revoked. */
export async function revokeAccessById(
  memberId: string,
  accessId: string,
  data: RevokeAccessInput,
  userId: string
): Promise<SystemAccessRow> {
  const [row] = await db
    .select()
    .from(projectTeamSystemAccess)
    .where(
      and(eq(projectTeamSystemAccess.id, accessId), isNull(projectTeamSystemAccess.revokedDate))
    )
    .limit(1);
  if (!row) throw new NotFoundError(noOpenGrantMessage);
  return revokeAccess(memberId, row.system, data, userId);
}

/** All access rows for a member (active + revoked), active first. */
export async function listAccess(memberId: string): Promise<SystemAccessRow[]> {
  return (
    db
      .select()
      .from(projectTeamSystemAccess)
      .where(eq(projectTeamSystemAccess.memberId, memberId))
      // active (revoked_date IS NULL) first, then by granted_date desc
      .orderBy(
        sql`${projectTeamSystemAccess.revokedDate} IS NULL DESC`,
        desc(projectTeamSystemAccess.grantedDate)
      )
  );
}
