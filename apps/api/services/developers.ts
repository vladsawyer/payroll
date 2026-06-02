import {
  assignments,
  developers,
  docTasks,
  monthlyEntries,
  projectTeamMembers,
} from '@payrollinc/database/schema';
import type { DeveloperCreate, DeveloperUpdate } from '@payrollinc/shared';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import { activeOnly, softDelete, stampCreate, touchUpdated } from '../lib/audit';
import { ValidationError } from '../lib/errors';

/**
 * Developers directory (F-13 / payroll-tpp).
 *
 * Tier-1 master WITHOUT a `version` column (data-model §1.2) → updates are plain
 * (no optimistic guard). Name search uses the GIN `(name gin_trgm_ops)` trigram
 * index. Soft-delete is blocked (422) when the developer is still referenced by
 * any ON DELETE RESTRICT FK — assignments, project_team_members, monthly_entries
 * (G-10 denormalized dev_id), or doc_tasks — so the user gets a friendly message
 * before the RESTRICT FK would raise a raw error.
 */

export type DeveloperRow = typeof developers.$inferSelect;

export const developerReferencedMessage =
  'Нельзя удалить: разработчик используется в назначениях/командах/начислениях';

export type ListDevelopersArgs = {
  q?: string;
  includeDeleted?: boolean;
};

/**
 * List developers. Default excludes soft-deleted. With `q`, filters by trigram
 * similarity (`similarity(name, q) > 0`) ordered by similarity desc; otherwise
 * orders by name.
 */
export async function listDevelopers(args: ListDevelopersArgs = {}): Promise<DeveloperRow[]> {
  const { q, includeDeleted } = args;
  const conditions = [];
  if (!includeDeleted) conditions.push(activeOnly(developers));

  const query = q?.trim();
  if (query) {
    conditions.push(sql`similarity(${developers.name}, ${query}) > 0`);
    return db
      .select()
      .from(developers)
      .where(and(...conditions))
      .orderBy(desc(sql`similarity(${developers.name}, ${query})`), asc(developers.name));
  }

  return db
    .select()
    .from(developers)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(asc(developers.name));
}

/** Single live developer (soft-deleted treated as absent). */
export async function getDeveloper(id: string): Promise<DeveloperRow | undefined> {
  const [row] = await db
    .select()
    .from(developers)
    .where(and(eq(developers.id, id), isNull(developers.deletedAt)))
    .limit(1);
  return row;
}

/** Same as getDeveloper but includes soft-deleted rows (for the includeDeleted views). */
export async function getDeveloperAny(id: string): Promise<DeveloperRow | undefined> {
  const [row] = await db.select().from(developers).where(eq(developers.id, id)).limit(1);
  return row;
}

export async function createDeveloper(
  data: DeveloperCreate,
  userId: string
): Promise<DeveloperRow> {
  const [row] = await db
    .insert(developers)
    .values({ id: crypto.randomUUID(), name: data.name, ...stampCreate(userId) })
    .returning();
  return row;
}

export async function updateDeveloper(
  id: string,
  data: DeveloperUpdate,
  userId: string
): Promise<DeveloperRow> {
  const [row] = await db
    .update(developers)
    .set({ ...(data.name !== undefined ? { name: data.name } : {}), ...touchUpdated(userId) })
    .where(and(eq(developers.id, id), isNull(developers.deletedAt)))
    .returning();
  return row;
}

/**
 * True if the developer is referenced by any active ON DELETE RESTRICT FK.
 * One EXISTS...OR round-trip across the four referencing tables.
 */
export async function isDeveloperReferenced(devId: string): Promise<boolean> {
  const [{ referenced }] = await db.execute<{ referenced: boolean }>(sql`
    SELECT (
      EXISTS (SELECT 1 FROM ${assignments} WHERE ${assignments.devId} = ${devId} AND ${assignments.deletedAt} IS NULL)
      OR EXISTS (SELECT 1 FROM ${projectTeamMembers} WHERE ${projectTeamMembers.devId} = ${devId} AND ${projectTeamMembers.deletedAt} IS NULL)
      OR EXISTS (SELECT 1 FROM ${monthlyEntries} WHERE ${monthlyEntries.devId} = ${devId})
      OR EXISTS (SELECT 1 FROM ${docTasks} WHERE ${docTasks.devId} = ${devId})
    ) AS referenced
  `);
  return referenced === true;
}

/** Soft-delete a developer; 422 if still referenced (RESTRICT FKs). */
export async function softDeleteDeveloper(id: string, userId: string): Promise<{ id: string }> {
  if (await isDeveloperReferenced(id)) {
    throw new ValidationError(developerReferencedMessage);
  }
  await db
    .update(developers)
    .set({ ...softDelete(), ...touchUpdated(userId) })
    .where(eq(developers.id, id));
  return { id };
}
