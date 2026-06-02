import {
  monthlyEntries,
  performerPersonalDataHistory,
  performers,
  projectTeamMembers,
} from '@payrollinc/database/schema';
import {
  PERFORMER_API_KEYS,
  PERFORMER_SNAPSHOT_KEYS,
  type PerformerCreate,
  type PerformerUpdate,
  performerToSnapshot,
} from '@payrollinc/shared';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import { activeOnly, softDelete, stampCreate, touchUpdated } from '../lib/audit';
import { ConflictError, NotFoundError, ValidationError } from '../lib/errors';
import type { Tx } from '../lib/tx';

/**
 * Performers (Исполнитель) registry (F-10 / payroll-05e).
 *
 * Dual RU + US PII blocks held simultaneously (FACT-013). On create AND on any
 * change to one of the 31 PII fields, a FULL snapshot (every key, snake_case,
 * G-07 order) is written to performer_personal_data_history (INV-42/43). Changing
 * only non-PII columns (work_email, edo_enabled, dev_id) writes NO snapshot.
 * Updates use the optimistic version guard (If-Match / INV-14). The snapshot key
 * names come exclusively from `performerToSnapshot` (payroll-9v6).
 */

export type PerformerRow = typeof performers.$inferSelect;

export const performerReferencedMessage =
  'Нельзя удалить: исполнитель используется в командах/начислениях';

/** camelCase API keys that map straight onto performer columns for create/update. */
const OPERATIONAL_KEYS = ['devId', 'workEmail', 'edoEnabled'] as const;
const WRITABLE_API_KEYS = [...PERFORMER_API_KEYS, ...OPERATIONAL_KEYS] as const;

/** Pick only the writable performer columns from a request payload. */
function pickWritable(data: Partial<PerformerCreate & PerformerUpdate>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of WRITABLE_API_KEYS) {
    if (key in data) out[key] = (data as Record<string, unknown>)[key];
  }
  return out;
}

/** Build the snake_case full snapshot from a persisted performer row. */
function snapshotOf(row: Record<string, unknown>) {
  return performerToSnapshot(row);
}

/** Insert one full-object history snapshot for the given (post-write) row. */
async function writeSnapshot(handle: Tx | typeof db, row: PerformerRow, userId: string) {
  await handle.insert(performerPersonalDataHistory).values({
    id: crypto.randomUUID(),
    performerId: row.id,
    savedBy: userId,
    snapshot: snapshotOf(row as Record<string, unknown>),
  });
}

export type ListPerformersArgs = { q?: string; includeDeleted?: boolean };

export async function listPerformers(args: ListPerformersArgs = {}): Promise<PerformerRow[]> {
  const { q, includeDeleted } = args;
  const conditions = [];
  if (!includeDeleted) conditions.push(activeOnly(performers));

  const query = q?.trim();
  if (query) {
    conditions.push(sql`similarity(${performers.fullName}, ${query}) > 0`);
    return db
      .select()
      .from(performers)
      .where(and(...conditions))
      .orderBy(desc(sql`similarity(${performers.fullName}, ${query})`), asc(performers.fullName));
  }

  return db
    .select()
    .from(performers)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(asc(performers.fullName));
}

export async function getPerformer(id: string): Promise<PerformerRow | undefined> {
  const [row] = await db
    .select()
    .from(performers)
    .where(and(eq(performers.id, id), isNull(performers.deletedAt)))
    .limit(1);
  return row;
}

/** Create a performer + its initial snapshot in one transaction. */
export async function createPerformer(
  data: PerformerCreate,
  userId: string
): Promise<PerformerRow> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(performers)
      .values({
        id: crypto.randomUUID(),
        ...pickWritable(data),
        ...stampCreate(userId),
      } as typeof performers.$inferInsert)
      .returning();
    await writeSnapshot(tx, row, userId);
    return row;
  });
}

/**
 * Update a performer under the optimistic version guard. Writes a new snapshot
 * IFF at least one of the 31 PII fields changed (INV-42). Non-PII-only changes
 * bump the version + audit but write no snapshot.
 */
export async function updatePerformer(
  id: string,
  data: Partial<PerformerUpdate>,
  expectedVersion: number,
  userId: string
): Promise<PerformerRow> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(performers)
      .where(and(eq(performers.id, id), isNull(performers.deletedAt)))
      .for('update')
      .limit(1);
    if (!current) throw new NotFoundError('Исполнитель не найден');
    if (current.version !== expectedVersion) throw new ConflictError(current);

    const writable = pickWritable(data);
    // Compare incoming snapshot (merged onto current) vs current snapshot.
    const beforeSnap = snapshotOf(current as Record<string, unknown>);
    const afterSnap = snapshotOf({ ...current, ...writable } as Record<string, unknown>);
    const piiChanged = PERFORMER_SNAPSHOT_KEYS.some((k) => beforeSnap[k] !== afterSnap[k]);

    const [updated] = await tx
      .update(performers)
      .set({
        ...writable,
        version: sql`${performers.version} + 1`,
        ...touchUpdated(userId),
      })
      .where(and(eq(performers.id, id), eq(performers.version, expectedVersion)))
      .returning();

    if (piiChanged) await writeSnapshot(tx, updated, userId);
    return updated;
  });
}

/** True if the performer is referenced by an active team member or any monthly entry. */
export async function isPerformerReferenced(performerId: string): Promise<boolean> {
  const [{ referenced }] = await db.execute<{ referenced: boolean }>(sql`
    SELECT (
      EXISTS (SELECT 1 FROM ${projectTeamMembers} WHERE ${projectTeamMembers.performerId} = ${performerId} AND ${projectTeamMembers.deletedAt} IS NULL)
      OR EXISTS (SELECT 1 FROM ${monthlyEntries} WHERE ${monthlyEntries.performerId} = ${performerId})
    ) AS referenced
  `);
  return referenced === true;
}

export async function softDeletePerformer(id: string, userId: string): Promise<{ id: string }> {
  if (await isPerformerReferenced(id)) {
    throw new ValidationError(performerReferencedMessage);
  }
  await db
    .update(performers)
    .set({ ...softDelete(), ...touchUpdated(userId) })
    .where(eq(performers.id, id));
  return { id };
}
