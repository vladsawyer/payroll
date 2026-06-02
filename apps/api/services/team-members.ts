import {
  clientRoles,
  developers,
  performers,
  projects,
  projectTeamMembers,
  projectTeamRateHistory,
} from '@payrollinc/database/schema';
import type {
  ChangeMemberRateInput,
  CreateMemberInput,
  PatchMemberInput,
} from '@payrollinc/shared';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import { softDelete, touchUpdated } from '../lib/audit';
import { ConflictError, NotFoundError, ValidationError } from '../lib/errors';
import { isPgError, PG_FK_VIOLATION } from '../lib/pg-error';
import { getEffectiveMemberRate, type RateHistoryRow } from './effective-rate';
import { appendMemberEvent } from './member-events';

/**
 * Project team members (F-07 / payroll-dfn): own rate + rate history, owner
 * curator (curator_user_id NOT NULL routing key, INV-50), version for the
 * compound-guard (INV-14), onboard/offboard/rate_change events through the shared
 * `appendMemberEvent` helper.
 *
 * Shared module (G-01): NO curator scoping, but `curator_user_id` is REQUIRED in
 * the payload as the payments-routing key. Rate changes run as ONE transaction
 * (INV-34). Soft-delete (deleted_at, INV-37) is distinct from offboard
 * (active=false + end_date).
 */

export type MemberRow = typeof projectTeamMembers.$inferSelect;

export const versionConflictMessage = 'Версия устарела';
export const fkInvalidMessage = 'Указана недоступная ссылка (проект/разработчик/исполнитель/роль)';

/** Current calendar month as 'YYYY-MM' (for resolving the effective rate). */
function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

/** 'YYYY-MM-DD' minus one day. */
function dayBefore(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Map a raw FK violation (23503) to the friendly 422; rethrow anything else. */
function mapFkViolation(err: unknown): never {
  if (isPgError(err, PG_FK_VIOLATION)) {
    throw new ValidationError(fkInvalidMessage);
  }
  throw err;
}

/** True if a LIVE row exists in a soft-deletable table. */
async function liveExists(
  table: typeof projects | typeof developers | typeof performers,
  id: string
): Promise<boolean> {
  const [row] = await db
    .select({ one: sql`1` })
    .from(table)
    .where(and(eq(table.id, id), isNull(table.deletedAt)))
    .limit(1);
  return row !== undefined;
}

/** True if a client_role with this id exists (Tier-2, no soft-delete). */
async function roleExists(id: string): Promise<boolean> {
  const [row] = await db
    .select({ one: sql`1` })
    .from(clientRoles)
    .where(eq(clientRoles.id, id))
    .limit(1);
  return row !== undefined;
}

/**
 * Add a member + onboard (single transaction): INSERT the member (version=1,
 * active=true, curator_user_id routing key) + a seed rate-history row
 * (effective_from=start_date, open) + an `onboard` event. FK-validates
 * project/dev/performer/client_role are present & live → 422.
 */
export async function addMember(data: CreateMemberInput, userId: string): Promise<MemberRow> {
  // Pre-validate the FKs for friendly 422s (the DB FK is the atomic backstop).
  if (!(await liveExists(projects, data.project_id))) throw new ValidationError(fkInvalidMessage);
  if (!(await liveExists(developers, data.dev_id))) throw new ValidationError(fkInvalidMessage);
  if (data.performer_id && !(await liveExists(performers, data.performer_id)))
    throw new ValidationError(fkInvalidMessage);
  if (data.client_role_id && !(await roleExists(data.client_role_id)))
    throw new ValidationError(fkInvalidMessage);

  try {
    return await db.transaction(async (tx) => {
      const memberId = crypto.randomUUID();
      const now = new Date();
      const [member] = await tx
        .insert(projectTeamMembers)
        .values({
          id: memberId,
          projectId: data.project_id,
          devId: data.dev_id,
          performerId: data.performer_id ?? null,
          clientRoleId: data.client_role_id ?? null,
          curatorUserId: data.curator_user_id, // routing key (INV-50)
          startDate: data.start_date,
          active: true,
          rate: data.rate,
          rateType: data.rate_type,
          rateCurrency: data.rate_currency,
          rateEffectiveFrom: data.start_date,
          version: 1,
          createdAt: now,
          updatedAt: now,
          updatedBy: userId,
        })
        .returning();

      await tx.insert(projectTeamRateHistory).values({
        id: crypto.randomUUID(),
        memberId,
        rate: data.rate,
        rateCurrency: data.rate_currency,
        rateType: data.rate_type,
        effectiveFrom: data.start_date,
        effectiveTo: null,
        changedBy: userId,
      });

      await appendMemberEvent(tx, memberId, {
        date: data.start_date,
        eventType: 'onboard',
        createdBy: userId,
      });

      return member;
    });
  } catch (err) {
    return mapFkViolation(err);
  }
}

/**
 * Rate change (INV-34, single transaction):
 *   BEGIN; SELECT … FOR UPDATE the member; close the open history row
 *   (effective_to = effective_from − 1 day); UPDATE member rate fields +
 *   version+1; INSERT a new open history row from effective_from; INSERT a
 *   rate_change event; COMMIT. Throwing inside rolls the whole tx back.
 */
export async function changeMemberRate(
  memberId: string,
  data: ChangeMemberRateInput,
  userId: string
): Promise<MemberRow> {
  return db.transaction(async (tx) => {
    const [member] = await tx
      .select()
      .from(projectTeamMembers)
      .where(and(eq(projectTeamMembers.id, memberId), isNull(projectTeamMembers.deletedAt)))
      .for('update')
      .limit(1);
    if (!member) throw new NotFoundError('Участник не найден');

    // Close the currently-open interval at effective_from − 1 day.
    await tx
      .update(projectTeamRateHistory)
      .set({ effectiveTo: dayBefore(data.effective_from) })
      .where(
        and(
          eq(projectTeamRateHistory.memberId, memberId),
          isNull(projectTeamRateHistory.effectiveTo)
        )
      );

    const [updated] = await tx
      .update(projectTeamMembers)
      .set({
        rate: data.rate,
        rateType: data.rate_type,
        rateCurrency: data.rate_currency,
        rateEffectiveFrom: data.effective_from,
        version: sql`${projectTeamMembers.version} + 1`,
        ...touchUpdated(userId),
      })
      .where(eq(projectTeamMembers.id, memberId))
      .returning();

    await tx.insert(projectTeamRateHistory).values({
      id: crypto.randomUUID(),
      memberId,
      rate: data.rate,
      rateCurrency: data.rate_currency,
      rateType: data.rate_type,
      effectiveFrom: data.effective_from,
      effectiveTo: null,
      changedBy: userId,
    });

    await appendMemberEvent(tx, memberId, {
      date: data.effective_from,
      eventType: 'rate_change',
      text: `${data.rate} ${data.rate_currency}`,
      createdBy: userId,
    });

    return updated;
  });
}

/**
 * Compound-guard PATCH (INV-14): UPDATE … SET …, version+1 WHERE id=$id AND
 * version=$expected. 0 rows → re-read: 409 «Версия устарела» if the row exists,
 * 404 if gone. Non-rate fields only (rate changes go through changeMemberRate;
 * the schema rejects a `rate` field).
 */
export async function patchMember(
  memberId: string,
  patch: Omit<PatchMemberInput, 'version'>,
  userId: string,
  expectedVersion: number
): Promise<MemberRow> {
  const fields = patch;
  const setFields: Record<string, unknown> = {};
  if (fields.performer_id !== undefined) setFields.performerId = fields.performer_id;
  if (fields.client_role_id !== undefined) setFields.clientRoleId = fields.client_role_id;
  if (fields.curator_user_id !== undefined) setFields.curatorUserId = fields.curator_user_id;
  if (fields.start_date !== undefined) setFields.startDate = fields.start_date;

  const updated = await db
    .update(projectTeamMembers)
    .set({
      ...setFields,
      version: sql`${projectTeamMembers.version} + 1`,
      ...touchUpdated(userId),
    })
    .where(
      and(
        eq(projectTeamMembers.id, memberId),
        eq(projectTeamMembers.version, expectedVersion),
        isNull(projectTeamMembers.deletedAt)
      )
    )
    .returning();

  if (updated.length === 1) return updated[0];

  const [current] = await db
    .select()
    .from(projectTeamMembers)
    .where(and(eq(projectTeamMembers.id, memberId), isNull(projectTeamMembers.deletedAt)))
    .limit(1);
  if (!current) throw new NotFoundError('Участник не найден');
  throw new ConflictError(current);
}

/** Offboard: active=false + end_date + offboard event. NOT a soft-delete. */
export async function offboardMember(
  memberId: string,
  data: { end_date: string },
  userId: string
): Promise<MemberRow> {
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(projectTeamMembers)
      .set({ active: false, endDate: data.end_date, ...touchUpdated(userId) })
      .where(and(eq(projectTeamMembers.id, memberId), isNull(projectTeamMembers.deletedAt)))
      .returning();
    if (!updated) throw new NotFoundError('Участник не найден');
    await appendMemberEvent(tx, memberId, {
      date: data.end_date,
      eventType: 'offboard',
      createdBy: userId,
    });
    return updated;
  });
}

/** Soft-delete a member (INV-37); history/events survive (CASCADE not triggered). */
export async function softDeleteMember(memberId: string, userId: string): Promise<{ id: string }> {
  await db
    .update(projectTeamMembers)
    .set({ ...softDelete(), ...touchUpdated(userId) })
    .where(eq(projectTeamMembers.id, memberId));
  return { id: memberId };
}

export type ListMembersArgs = { projectId: string };

/** Live members of a project (excludes soft-deleted, includes offboarded). */
export async function listMembers(args: ListMembersArgs): Promise<MemberRow[]> {
  return db
    .select()
    .from(projectTeamMembers)
    .where(
      and(eq(projectTeamMembers.projectId, args.projectId), isNull(projectTeamMembers.deletedAt))
    )
    .orderBy(asc(projectTeamMembers.startDate));
}

/** A live member by id (soft-deleted treated as absent). */
export async function getMember(memberId: string): Promise<MemberRow | undefined> {
  const [row] = await db
    .select()
    .from(projectTeamMembers)
    .where(and(eq(projectTeamMembers.id, memberId), isNull(projectTeamMembers.deletedAt)))
    .limit(1);
  return row;
}

/** Member card: member + dev/performer/client_role names + effective rate. */
export type MemberCard = MemberRow & {
  devName: string;
  performerName: string | null;
  clientRoleName: string | null;
  effectiveRate: RateHistoryRow | undefined;
};

export async function getMemberCard(memberId: string): Promise<MemberCard | undefined> {
  const [row] = await db
    .select({
      member: projectTeamMembers,
      devName: developers.name,
      performerName: performers.fullName,
      clientRoleName: clientRoles.roleName,
    })
    .from(projectTeamMembers)
    .innerJoin(developers, eq(developers.id, projectTeamMembers.devId))
    .leftJoin(performers, eq(performers.id, projectTeamMembers.performerId))
    .leftJoin(clientRoles, eq(clientRoles.id, projectTeamMembers.clientRoleId))
    .where(and(eq(projectTeamMembers.id, memberId), isNull(projectTeamMembers.deletedAt)))
    .limit(1);
  if (!row) return undefined;
  const effectiveRate = await getEffectiveMemberRate(memberId, currentMonth());
  return {
    ...row.member,
    devName: row.devName,
    performerName: row.performerName,
    clientRoleName: row.clientRoleName,
    effectiveRate,
  };
}
