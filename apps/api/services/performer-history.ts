import { performerPersonalDataHistory } from '@payrollinc/database/schema';
import {
  diffSnapshots,
  type PerformerApiPii,
  type PerformerSnapshot,
  type SnapshotDiffEntry,
  snapshotToPerformer,
} from '@payrollinc/shared';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db';
import { NotFoundError } from '../lib/errors';

/**
 * Performer PII history reads (F-10 / payroll-05e). The snake_case → camelCase
 * boundary + ordering live here so the web never touches snake_case. The diff is
 * computed server-side over `PERFORMER_SNAPSHOT_KEYS` (single ordering source).
 */

export interface PerformerHistoryItem {
  id: string;
  savedAt: string;
  savedBy: string | null;
  /** camelCase snapshot (via snapshotToPerformer). */
  snapshot: PerformerApiPii;
}

/** History rows for a performer, newest first (idx_pdh_performer_saved). */
export async function listPerformerHistory(performerId: string): Promise<PerformerHistoryItem[]> {
  const rows = await db
    .select()
    .from(performerPersonalDataHistory)
    .where(eq(performerPersonalDataHistory.performerId, performerId))
    .orderBy(desc(performerPersonalDataHistory.savedAt));
  return rows.map((r) => ({
    id: r.id,
    savedAt: r.savedAt.toISOString(),
    savedBy: r.savedBy,
    snapshot: snapshotToPerformer(r.snapshot as Partial<PerformerSnapshot>),
  }));
}

/** Fetch a single raw snake_case snapshot for a history row scoped to a performer. */
async function rawSnapshot(
  performerId: string,
  historyId: string
): Promise<Partial<PerformerSnapshot>> {
  const [row] = await db
    .select()
    .from(performerPersonalDataHistory)
    .where(
      and(
        eq(performerPersonalDataHistory.id, historyId),
        eq(performerPersonalDataHistory.performerId, performerId)
      )
    )
    .limit(1);
  if (!row) throw new NotFoundError('Версия истории не найдена');
  return row.snapshot as Partial<PerformerSnapshot>;
}

/**
 * Structured per-field diff between two history rows (`from` older, `to` newer),
 * over `PERFORMER_SNAPSHOT_KEYS` order. Both ids must belong to `performerId`.
 */
export async function diffPerformerHistory(
  performerId: string,
  fromId: string,
  toId: string
): Promise<SnapshotDiffEntry[]> {
  const [from, to] = await Promise.all([
    rawSnapshot(performerId, fromId),
    rawSnapshot(performerId, toId),
  ]);
  return diffSnapshots(from, to);
}
