import { developers, docTasks } from '@payrollinc/database/schema';
import { and, eq, type SQL } from 'drizzle-orm';
import { db } from '../../db';
import type { UserRole } from '../../lib/rbac';
import { curatorScope } from '../../lib/scope';

/**
 * payroll-icw (F-27) — the closing-docs read/audit view.
 *
 * Curator → auto-scoped to OWN rows (G-01 via `curatorScope`). DocRole + FD →
 * unscoped (audit, rbac §2.1): `curatorScope` returns `undefined` for them and
 * Drizzle's `and()` drops it, so the same call site serves both. Filters by
 * `month` (always) and optional `dev_id`. Each row carries the joined developer
 * name for display plus the edo fields + version (camelCase, `docTaskSchema`).
 */

export type DocTaskListItem = {
  id: string;
  month: string;
  curatorUserId: string;
  devId: string;
  devName: string;
  task: string | null;
  docReady: 'not_ready' | 'ready';
  status: 'pending' | 'done';
  edoSigned: boolean;
  edoSignedAt: string | null;
  version: number;
  updatedAt: string;
  updatedBy: string | null;
};

export async function listDocTasks(
  user: { id: string; role: UserRole },
  filter: { month: string; devId?: string }
): Promise<DocTaskListItem[]> {
  const predicates: Array<SQL | undefined> = [
    eq(docTasks.month, filter.month),
    curatorScope(user, docTasks.curatorUserId),
  ];
  if (filter.devId) {
    predicates.push(eq(docTasks.devId, filter.devId));
  }

  const rows = await db
    .select({
      id: docTasks.id,
      month: docTasks.month,
      curatorUserId: docTasks.curatorUserId,
      devId: docTasks.devId,
      devName: developers.name,
      task: docTasks.task,
      docReady: docTasks.docReady,
      status: docTasks.status,
      edoSigned: docTasks.edoSigned,
      edoSignedAt: docTasks.edoSignedAt,
      version: docTasks.version,
      updatedAt: docTasks.updatedAt,
      updatedBy: docTasks.updatedBy,
    })
    .from(docTasks)
    .innerJoin(developers, eq(developers.id, docTasks.devId))
    .where(and(...predicates));

  return rows.map((r) => ({
    ...r,
    updatedAt: r.updatedAt.toISOString(),
  }));
}
